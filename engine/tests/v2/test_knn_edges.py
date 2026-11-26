"""The 3D map's neighbour edges: the same pairs as an exact full sort, found without sorting every row."""
from __future__ import annotations

import time

import numpy as np

from wisp_slice.v2.embedding import knn_edges


def reference(matrix: np.ndarray, k: int) -> np.ndarray:
    sims = matrix @ matrix.T
    np.fill_diagonal(sims, -np.inf)
    top = np.argsort(-sims, axis=1, kind="stable")[:, :k]
    pairs = {(min(a, int(b)), max(a, int(b))) for a in range(len(matrix)) for b in top[a]}
    return np.array(sorted(pairs), dtype=np.int64).reshape(-1, 2)


def unit_rows(n: int, dim: int = 24, seed: int = 3) -> np.ndarray:
    m = np.random.default_rng(seed).standard_normal((n, dim)).astype(np.float32)
    return m / np.linalg.norm(m, axis=1, keepdims=True)


def test_edges_match_an_exact_full_sort_across_blocks():
    m = unit_rows(2300)                        # three blocks of 1024 rows
    got = knn_edges(m, 3)
    assert got.dtype == np.int64 and got.shape[1] == 2
    assert np.array_equal(got, reference(m, 3))
    assert (got[:, 0] < got[:, 1]).all()       # undirected, never a self pair


def test_tiny_databases_and_large_k():
    assert knn_edges(unit_rows(1), 3).shape == (0, 2)
    m = unit_rows(3)
    assert np.array_equal(knn_edges(m, 5), reference(m, 2))     # k is limited to n - 1


def test_edges_for_a_big_database_do_not_sort_every_row():
    m = unit_rows(9000, dim=64)
    t = time.perf_counter()
    knn_edges(m, 3)
    # A full sort of 9,000 similarities per row took about 5 s here; the partition takes well under 2 s.
    assert time.perf_counter() - t < 4.0
