"""Similarity layout for the Observe map: UMAP on the embeddings, cached next to the PCA projection.

`umap` is imported only inside `build()` (a job), never at engine start: the import costs seconds and the first fit
adds the Numba compile. Below MIN_PASSAGES UMAP has too little to work with (it needs more points than neighbours),
so the map stays on PCA and reports it.

Group by theme (2C): the same files exist once per arrangement. The default arrangement ("source") lays out the stored
vectors; "theme" lays out the vectors with each source's own mean taken away (`theme_matrix`: a theme layout groups
passages by what they are about, not by which book they are in). A theme layout's files are named
`<count>-<model>-<hash>-theme.…`, its manifest says `"mode": "theme"` (a manifest without a mode is a "source" one), and
`purge_stale` keeps the current files of both. Searches never use this matrix: they rank by the stored vectors.

Files in `projections/<db_id>/`, all named `<count>-<model>-<hash>.…` where <hash> covers the chunk ids in order:
`.umap3.npy` (count x 3), `.umap2.npy` (count x 2, from the same neighbour graph), `.nn_idx.npy` and `.nn_dist.npy`
(the kNN graph UMAP used; later features reuse it), `.pagerank.npy` (graph.py: PageRank on that graph, which picks each
region's central passage), `.layout.json`, the manifest, written last, and `.regions.json`
(regions.py: regions, outlines and labels, tied to the manifest it was computed from). A cache is used
only when the manifest matches the current algorithm, umap-learn version, parameters, seed, count, model and ids.
"""
from __future__ import annotations

import hashlib
import json
import warnings
from importlib import metadata
from pathlib import Path
from typing import Any, Callable

import numpy as np

from ..errors import WispError
from .util import err

ALGORITHM = "umap"
ALGORITHM_VERSION = 1
MIN_PASSAGES = 50
SEED = 1337
N_NEIGHBORS = 15
PARAMETERS: dict[str, Any] = {"metric": "cosine", "n_neighbors": N_NEIGHBORS, "min_dist": 0.1,
                              "compatibility_layout": True, "n_jobs": 1}
MODES = ("source", "theme")
DEFAULT_MODE = "source"
DEFAULT_VECTORS = "document"   # which vectors the layout is fitted to; "clustering" (3D): the second set a database can be built with
MIN_THEME_SOURCES = 2          # a theme arrangement needs at least two sources: one source's mean is the whole database's
THEME_SHRINK = 5.0             # a source of n passages gives up n / (n + THEME_SHRINK) of its mean: a lone passage keeps most of itself
THEME_PARAMETERS: dict[str, Any] = {"method": "source_mean_subtraction", "shrinkage": THEME_SHRINK, "renormalised": True}
SUFFIXES = ("umap3.npy", "umap2.npy", "nn_idx.npy", "nn_dist.npy", "pagerank.npy", "layout.json", "regions.json")
# Progress is reported out of 100: the neighbour graph and the 3D fit carry most of the time. The regions stage
# (density, outlines, labels: about a second at 20k passages) follows the 2D fit and is reported by build().
STAGES = (("neighbours", 0), ("layout_3d", 35), ("layout_2d", 85))
REGIONS_STAGE = ("regions", 95)


def chunk_hash(chunk_ids: list[str]) -> str:
    h = hashlib.sha256()
    for cid in chunk_ids:
        h.update(cid.encode("utf-8"))
        h.update(b"\n")
    return h.hexdigest()[:16]


def umap_version() -> str:
    """The installed umap-learn version, without importing it."""
    try:
        return metadata.version("umap-learn")
    except metadata.PackageNotFoundError:
        return "unknown"


def check_mode(mode: str) -> str:
    if mode not in MODES:
        raise err("invalid_request", "grouping must be source or theme.", 422, field="grouping")
    return mode


def theme_matrix(matrix: np.ndarray, source_ids: list[str]) -> np.ndarray:
    """The vectors with each source's own mean subtracted, as unit rows (float32), for a "group by theme" layout.

    A source of n passages has `n / (n + THEME_SHRINK)` of its mean taken away, so a source of one or two passages is not
    flattened to a zero vector (its passages keep most of their own direction) while a long book is centred almost fully.
    Deterministic; no randomness. A row that is still all zeros is left as the stored (unit) vector.
    """
    if len(source_ids) != len(matrix):
        raise err("invalid_request", "Every passage needs a source.", 422)
    data = np.asarray(matrix, dtype=np.float64)
    codes: dict[str, int] = {}
    group = np.fromiter((codes.setdefault(s, len(codes)) for s in source_ids), dtype=np.int64, count=len(source_ids))
    sums = np.zeros((len(codes), data.shape[1]), dtype=np.float64)
    np.add.at(sums, group, data)
    counts = np.bincount(group, minlength=len(codes)).astype(np.float64)
    means = sums / counts[:, None] * (counts / (counts + THEME_SHRINK))[:, None]
    out = data - means[group]
    norms = np.linalg.norm(out, axis=1)
    flat = norms < 1e-9
    out[flat] = data[flat]
    norms[flat] = np.linalg.norm(data[flat], axis=1)
    norms[norms < 1e-12] = 1.0
    return np.ascontiguousarray(out / norms[:, None], dtype=np.float32)


class LayoutCache:
    """The cache files of one (count, model, chunk ids, mode) state of one database."""

    def __init__(self, directory: Path, count: int, model_slug: str, ids_hash: str, mode: str = DEFAULT_MODE,
                 vectors: str = DEFAULT_VECTORS) -> None:
        self.directory, self.count, self.model, self.ids_hash = directory, count, model_slug, ids_hash
        self.mode = check_mode(mode)
        self.vectors = vectors
        self.base = f"{count}-{model_slug}-{ids_hash}"
        self.stem = self.base if mode == DEFAULT_MODE else f"{self.base}-{mode}"

    def stems(self) -> list[str]:
        """The stems of this state in every mode: what `purge_stale` keeps."""
        return [self.base] + [f"{self.base}-{m}" for m in MODES if m != DEFAULT_MODE]

    def path(self, suffix: str) -> Path:
        return self.directory / f"{self.stem}.{suffix}"

    def expected(self) -> dict[str, Any]:
        out = {"algorithm": ALGORITHM, "algorithm_version": ALGORITHM_VERSION, "umap_learn": umap_version(),
               "parameters": PARAMETERS, "seed": SEED, "passage_count": self.count, "model": self.model,
               "chunk_hash": self.ids_hash, "mode": self.mode}
        if self.mode == "theme":
            out["theme"] = THEME_PARAMETERS
        if self.vectors != DEFAULT_VECTORS:       # a layout of the search vectors carries no mention, as before 3D
            out["vectors"] = self.vectors
        return out

    @staticmethod
    def _recorded(data: dict) -> dict:
        """A stored record as `expected()` would have written it: a record from before modes existed is a "source" one."""
        return data if "mode" in data else {**data, "mode": DEFAULT_MODE}

    def manifest(self) -> dict | None:
        try:
            data = json.loads(self.path("layout.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None
        return data if isinstance(data, dict) else None

    def valid(self) -> bool:
        data = self.manifest()
        if data is None:
            return False
        data = self._recorded(data)
        if any(data.get(k) != v for k, v in self.expected().items()) or ("theme" in data) != (self.mode == "theme"):
            return False
        if data.get("vectors", DEFAULT_VECTORS) != self.vectors:
            return False
        shapes = {"umap3.npy": (self.count, 3), "umap2.npy": (self.count, 2), "nn_idx.npy": (self.count, N_NEIGHBORS),
                  "nn_dist.npy": (self.count, N_NEIGHBORS)}
        for suffix, shape in shapes.items():
            path = self.path(suffix)
            if not path.is_file():
                return False
            try:
                if np.load(path, mmap_mode="r").shape != shape:
                    return False
            except (OSError, ValueError):
                return False
        return True

    def load(self, dims: int = 3) -> np.ndarray:
        return np.load(self.path("umap3.npy" if dims == 3 else "umap2.npy"))

    def load_graph(self) -> tuple[np.ndarray, np.ndarray]:
        return np.load(self.path("nn_idx.npy")), np.load(self.path("nn_dist.npy"))

    def pagerank(self) -> np.ndarray:
        """PageRank of the saved graph (float64, one per passage). Computed by the layout job; a layout saved before
        this existed computes it here, once, from the graph (a second or less at 20k passages)."""
        from . import graph  # noqa: PLC0415
        path = self.path("pagerank.npy")
        try:
            saved = np.load(path)
            if saved.shape == (self.count,):
                return saved
        except (OSError, ValueError):
            pass
        rank = graph.pagerank(self.load_graph()[0])
        temp = self.directory / f".{self.stem}.pagerank.tmp.npy"
        np.save(temp, rank)
        temp.replace(path)
        return rank

    def load_regions(self) -> dict | None:
        """The cached regions payload when it belongs to the current layout, else None."""
        from . import regions as regions_mod  # noqa: PLC0415
        try:
            data = json.loads(self.path("regions.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None
        if (not isinstance(data, dict) or data.get("regions_version") != regions_mod.REGIONS_VERSION
                or not isinstance(data.get("layout"), dict) or self._recorded(data["layout"]) != self.expected()
                or not self.valid()
                or len(data.get("point_region", ())) != self.count):
            return None
        return data

    def save_regions(self, payload: dict) -> None:
        temp = self.directory / f".{self.stem}.regions.json.tmp"
        temp.write_text(json.dumps({**payload, "layout": self.expected()}, separators=(",", ":")), encoding="utf-8")
        temp.replace(self.path("regions.json"))

    def purge_stale(self) -> None:
        """Removes layout files of other states of this database (older counts, models, id sets)."""
        for suffix in SUFFIXES:
            for old in self.directory.glob(f"*.{suffix}"):
                if not any(old.name.startswith(stem + ".") for stem in self.stems()):
                    old.unlink(missing_ok=True)

    def save(self, coords3: np.ndarray, coords2: np.ndarray, knn_idx: np.ndarray, knn_dist: np.ndarray) -> None:
        self.directory.mkdir(parents=True, exist_ok=True)
        arrays = {"umap3.npy": coords3, "umap2.npy": coords2, "nn_idx.npy": knn_idx, "nn_dist.npy": knn_dist}
        self.path("layout.json").unlink(missing_ok=True)        # a half-written set is never taken for a good one
        self.path("regions.json").unlink(missing_ok=True)       # regions follow the layout they were computed from
        self.path("pagerank.npy").unlink(missing_ok=True)       # and PageRank follows the graph
        for suffix, array in arrays.items():
            temp = self.directory / f".{self.stem}.{suffix}.tmp.npy"
            np.save(temp, array)
            temp.replace(self.path(suffix))
        manifest = {**self.expected(), "files": sorted(arrays)}
        temp = self.directory / f".{self.stem}.layout.json.tmp"
        temp.write_text(json.dumps(manifest, indent=1), encoding="utf-8")
        temp.replace(self.path("layout.json"))
        self.purge_stale()


def available() -> bool:
    from importlib.util import find_spec
    return find_spec("umap") is not None


def fit(matrix: np.ndarray, *, check: Callable[[], None] = lambda: None,
        progress: Callable[..., None] = lambda *_a, **_k: None) -> dict[str, np.ndarray]:
    """3D layout, then the 2D layout from the same neighbour graph. Deterministic for a fixed seed (one thread).

    check() runs between the stages; a fit that has started cannot be interrupted.
    """
    count = len(matrix)
    if count < MIN_PASSAGES:
        raise err("layout_too_small", f"A similarity layout needs at least {MIN_PASSAGES} passages.", 409)
    try:
        import umap  # noqa: PLC0415  (lazy on purpose: see the module note)
        from umap.umap_ import nearest_neighbors  # noqa: PLC0415
    except ImportError as exc:
        raise err("layout_unavailable", "The similarity layout is not available in this build.", 409) from exc
    data = np.ascontiguousarray(matrix, dtype=np.float32)
    total = 100
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")      # umap warns that a seed makes it single-threaded: that is the intent
        progress("neighbours", STAGES[0][1], total)
        check()
        idx, dist, _ = nearest_neighbors(data, N_NEIGHBORS, "cosine", {}, True, np.random.RandomState(SEED),
                                         n_jobs=1, compatibility_layout=True, nearest_neighbor_backend="pynndescent",
                                         graph_only=True)
        idx, dist = np.ascontiguousarray(idx, dtype=np.int32), np.ascontiguousarray(dist, dtype=np.float32)
        progress("layout_3d", STAGES[1][1], total)
        check()
        out: dict[str, np.ndarray] = {}
        for dims, name, stage_at in ((3, "umap3", STAGES[1][1]), (2, "umap2", STAGES[2][1])):
            if dims == 2:
                progress("layout_2d", stage_at, total)
                check()
            reducer = umap.UMAP(n_components=dims, metric=PARAMETERS["metric"], n_neighbors=N_NEIGHBORS,
                                min_dist=PARAMETERS["min_dist"], random_state=SEED, compatibility_layout=True,
                                precomputed_knn=(idx, dist, None))
            coords = np.asarray(reducer.fit_transform(data), dtype=np.float32)
            if coords.shape != (count, dims) or not np.isfinite(coords).all():
                raise WispError("layout_failed", "The similarity layout did not produce usable positions.", status_code=500)
            out[name] = coords
    return {**out, "nn_idx": idx, "nn_dist": dist}


def build(matrix: np.ndarray, cache: LayoutCache, *, check: Callable[[], None] = lambda: None,
          progress: Callable[..., None] = lambda *_a, **_k: None,
          regions: Callable[[np.ndarray, np.ndarray], dict] | None = None) -> None:
    """Fits and saves the layout, then (when `regions(coords2, coords3)` is given) the regions. The layout is usable
    as soon as it is saved: a failure in the regions stage fails the job but does not take the layout away."""
    result = fit(matrix, check=check, progress=progress)
    check()
    cache.save(result["umap3"], result["umap2"], result["nn_idx"], result["nn_dist"])
    cache.pagerank()                                            # PageRank on the saved graph: the regions' central passages
    if regions is not None:
        progress(REGIONS_STAGE[0], REGIONS_STAGE[1], 100)
        check()
        cache.save_regions(regions(result["umap2"], result["umap3"]))
    progress("complete", 100, 100)
