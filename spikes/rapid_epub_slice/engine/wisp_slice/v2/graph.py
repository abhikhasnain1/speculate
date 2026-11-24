"""Graph logic on the saved k=15 neighbour graph (Observe phase D5): PageRank and bridge scores.

The graph is `nn_idx` (count x k): row i lists the k nearest passages of passage i, nearest first. It is the same graph
UMAP used (layout.py saves it next to the layout), so these numbers never need the embeddings again.

* `pagerank`: SciPy sparse power iteration. A passage "links" to each of its neighbours, so a passage many others
  list as a neighbour (and that sit among well-linked ones) ranks high. A region's **central passage** is its member
  with the highest PageRank (regions.py uses `central`).
* `bridge_scores`: how evenly a passage's neighbours split between two regions. Its **bridge score** is the smaller of
  its two largest neighbour-region shares, counted only when the second share is at least `MIN_SECOND_SHARE`; below
  that the passage sits inside one region and scores 0. With two regions given, the score is the smaller of the
  shares of those two.

Everything is deterministic: no randomness, and ties fall to the lower passage or region index.
"""
from __future__ import annotations

from typing import Any

import numpy as np

DAMPING = 0.85
MAX_ITERATIONS = 200
TOLERANCE = 1e-12
MIN_SECOND_SHARE = 0.3


def pagerank(nn_idx: np.ndarray, *, damping: float = DAMPING, tol: float = TOLERANCE,
             max_iter: int = MAX_ITERATIONS, weights: np.ndarray | None = None) -> np.ndarray:
    """PageRank of the directed graph "i points at each of nn_idx[i]" (float64, sums to 1).

    `weights` (same shape as nn_idx) gives each edge a weight; by default every edge of a passage counts the same.
    Every passage has k out-edges, so there are no dangling nodes. An empty graph returns an empty vector.
    """
    from scipy import sparse  # noqa: PLC0415  (lazy: the engine starts without importing SciPy)
    idx = np.asarray(nn_idx)
    n = int(idx.shape[0]) if idx.ndim == 2 else 0
    if n == 0 or idx.shape[1] == 0:
        return np.zeros(n, dtype=np.float64)
    k = idx.shape[1]
    w = np.ones(idx.shape, dtype=np.float64) if weights is None else np.asarray(weights, dtype=np.float64)
    w = w / np.maximum(w.sum(axis=1, keepdims=True), 1e-300)                    # each row sums to 1
    rows = np.repeat(np.arange(n), k)
    transition = sparse.csr_matrix((w.ravel(), (rows, idx.ravel().astype(np.int64))), shape=(n, n))
    incoming = transition.T.tocsr()
    rank = np.full(n, 1.0 / n)
    teleport = (1.0 - damping) / n
    for _ in range(max_iter):
        nxt = damping * (incoming @ rank) + teleport
        nxt /= nxt.sum()                                                       # absorbs rounding drift
        done = float(np.abs(nxt - rank).sum()) < tol
        rank = nxt
        if done:
            break
    return rank


def central(members: np.ndarray, rank: np.ndarray) -> int:
    """The member with the highest PageRank (the lowest index among equals): a region's central passage."""
    members = np.asarray(members)
    return int(members[int(np.argmax(rank[members]))])


def region_counts(nn_idx: np.ndarray, assignment: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """(row, region, count) for every region that appears among a passage's neighbours, rows ascending, and within a
    row by count descending then region ascending. Neighbours outside every region (-1) are not counted."""
    idx = np.asarray(nn_idx)
    n, k = idx.shape
    assign = np.asarray(assignment)
    nb = assign[idx]
    width = int(assign.max()) + 2 if assign.size else 2
    rows = np.repeat(np.arange(n, dtype=np.int64), k)
    valid = nb.ravel() >= 0
    keys, counts = np.unique(rows[valid] * width + nb.ravel()[valid].astype(np.int64), return_counts=True)
    row, region = keys // width, keys % width
    order = np.lexsort((region, -counts, row))
    return row[order], region[order], counts[order]


def bridge_scores(nn_idx: np.ndarray, assignment: np.ndarray, *, min_second: float = MIN_SECOND_SHARE) -> dict[str, Any]:
    """Per passage: the two regions its neighbours fall into most, their shares, and the bridge score.

    Returns arrays aligned to the passages: `score` (float32; 0 when the second share is under `min_second`),
    `a` and `b` (the two regions, -1 where there is none) and `share_a`, `share_b` (shares of the k neighbours).
    """
    idx = np.asarray(nn_idx)
    n = int(idx.shape[0])
    out = {"score": np.zeros(n, np.float32), "a": np.full(n, -1, np.int32), "b": np.full(n, -1, np.int32),
           "share_a": np.zeros(n, np.float32), "share_b": np.zeros(n, np.float32)}
    if n == 0 or idx.shape[1] == 0:
        return out
    k = idx.shape[1]
    row, region, count = region_counts(idx, assignment)
    if row.size == 0:
        return out
    first = np.r_[True, row[1:] != row[:-1]]
    start = np.flatnonzero(first)
    out["a"][row[start]] = region[start]
    out["share_a"][row[start]] = count[start] / k
    has_second = start + 1 < row.size
    has_second[has_second] = row[start[has_second] + 1] == row[start[has_second]]
    second = start[has_second] + 1
    out["b"][row[second]] = region[second]
    out["share_b"][row[second]] = count[second] / k
    out["score"] = np.where(out["share_b"] >= min_second, out["share_b"], 0.0).astype(np.float32)
    return out


def pair_scores(nn_idx: np.ndarray, assignment: np.ndarray, a: int, b: int, *,
                min_second: float = MIN_SECOND_SHARE) -> dict[str, Any]:
    """The same fields for one chosen pair of regions: the score is the smaller of the neighbour shares in `a` and in
    `b` (0 when it is under `min_second`), whatever a passage's other neighbours do."""
    idx = np.asarray(nn_idx)
    n = int(idx.shape[0])
    if n == 0 or idx.shape[1] == 0:
        return bridge_scores(idx, assignment)
    nb = np.asarray(assignment)[idx]
    share_a = (nb == a).sum(axis=1) / idx.shape[1]
    share_b = (nb == b).sum(axis=1) / idx.shape[1]
    score = np.minimum(share_a, share_b)
    return {"score": np.where(score >= min_second, score, 0.0).astype(np.float32),
            "a": np.full(n, a, np.int32), "b": np.full(n, b, np.int32),
            "share_a": share_a.astype(np.float32), "share_b": share_b.astype(np.float32)}
