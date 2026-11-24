"""Explicit synthetic benchmark: python -m tests.benchmark_analysis.

All generated data lives in a fresh external temporary directory. Printed output
contains only numerical timings/counts; no source, probe, index IDs or paths.
"""
from __future__ import annotations

import json
import argparse
import ctypes
import os
from pathlib import Path
import tempfile
from time import perf_counter

import numpy as np

from wisp_slice.analysis import AnalysisEngine
from wisp_slice.engine import WispEngine
from wisp_slice.experiments import ExperimentStore, canonical
from wisp_slice.storage import CacheStore
from .test_analysis import cache_book, request
from .test_engine import FakeCandidates, FakeEmbedder


class SyntheticWideModel(FakeEmbedder):
    dimension = 768

    def embed_query(self, text):
        vector = np.zeros(self.dimension, dtype=np.float32)
        vector[0 if text == "red" else 1] = 1
        return vector


def peak_working_set_mib():
    if os.name != "nt":
        return None
    class Counters(ctypes.Structure):
        _fields_ = [("cb", ctypes.c_ulong), ("PageFaultCount", ctypes.c_ulong),
                    ("PeakWorkingSetSize", ctypes.c_size_t), ("WorkingSetSize", ctypes.c_size_t),
                    ("QuotaPeakPagedPoolUsage", ctypes.c_size_t), ("QuotaPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t), ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                    ("PagefileUsage", ctypes.c_size_t), ("PeakPagefileUsage", ctypes.c_size_t)]
    counters = Counters()
    counters.cb = ctypes.sizeof(counters)
    current_process = ctypes.windll.kernel32.GetCurrentProcess
    current_process.restype = ctypes.c_void_p
    get_info = ctypes.windll.psapi.GetProcessMemoryInfo
    get_info.argtypes = [ctypes.c_void_p, ctypes.POINTER(Counters), ctypes.c_ulong]
    if get_info(current_process(), ctypes.byref(counters), counters.cb):
        return round(counters.PeakWorkingSetSize / 1024**2, 1)
    return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--books", type=int, default=1)
    parser.add_argument("--passages-per-book", type=int, default=10_000)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="wisp-synthetic-research-") as folder:
        store = CacheStore(Path(folder) / "private")
        provider = SyntheticWideModel()
        engine = WispEngine(store=store, embedder=provider, pos_extractor=FakeCandidates())
        analysis = AnalysisEngine(engine, store, ExperimentStore(store.root))
        count = args.passages_per_book
        books = []
        for book_index in range(args.books):
            vectors = np.random.default_rng(17 + book_index).normal(size=(count, provider.dimension)).astype(np.float32)
            books.append(cache_book(store, key=f"book-{book_index}", source=f"invented-{book_index}",
                                    texts=[f"Invented benchmark passage {i}." for i in range(count)], vectors=vectors,
                                    model={"name": provider.model_name, "identity": provider.model_identity(), "dimension": provider.dimension}))
        started = perf_counter()
        result = analysis.run(request(books, point_limit=800))
        first_seconds = perf_counter() - started
        started = perf_counter()
        repeated = analysis.run(request(books, point_limit=800, queries=["blue", "red"]))
        repeated_seconds = perf_counter() - started
        started = perf_counter()
        analysis.neighbors(result["experiment_id"], result["passages"][0]["passage_id"])
        neighbor_seconds = perf_counter() - started
        print(json.dumps({"synthetic": True, "books": args.books, "passages": count * args.books, "dimensions": provider.dimension,
                          "queries": 2, "plotted_passages": len(result["passages"]),
                          "pca_fit_passages": result["runs"][0]["projection"]["fit_count"],
                          "initial_seconds": round(first_seconds, 3), "projection_cache_reuse_seconds": round(repeated_seconds, 3),
                          "neighbor_seconds": round(neighbor_seconds, 3), "public_payload_bytes": len(canonical(result)),
                          "projection_cache_hit": repeated["runs"][0]["projection"]["cache_hit"],
                          "process_peak_working_set_mib": peak_working_set_mib()}))


if __name__ == "__main__":
    main()
