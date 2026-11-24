"""Regions and their labels for the Observe Overview: density on the 2D layout, outlines, class-based TF-IDF words.

Pipeline (all numpy/scipy, deterministic, no randomness):
  1. a 256 x 256 grid of passage counts over the padded bounds of the 2D layout (square cells);
  2. a Gaussian blur whose sigma follows the passage count (more passages, less blur), at two strengths: a coarse
     level for the zoomed-out view and a fine level for the zoomed-in one;
  3. a threshold relative to the density peak, then `scipy.ndimage.label` on what is above it -> regions;
  4. every passage takes the region of its grid cell (-1 where the density is low); regions under ~1 % are dropped;
  5. outlines from `marching_squares` at two or three density levels (no scikit-image);
  6. labels: class-based TF-IDF of the content words (`vocab.tokens`), each region against the whole database;
7. a region's example passage is its **central passage**: the member with the highest PageRank on the saved neighbour
   graph (graph.py). Without a PageRank (a caller that has no graph) it falls back to the member nearest the density peak.

Refining: a map of REFINE_FROM passages or more that comes out as fewer than MIN_REGIONS regions at a level, or with one
region swallowing most of it, is not left like that. A short ladder of smaller blurs and higher thresholds is tried
first; if density cannot split it, the passages are split by their 2D position (seeded k-means, k from a silhouette score
on a sample) and each region's outline is drawn from its own density with the same contour code. Small maps are left as
they are.

`build()` returns the JSON payload that is cached as `<key>.regions.json`. Titles of sources are passed in.
"""
from __future__ import annotations

import math
from collections import Counter
from typing import Any, Callable

import numpy as np

from . import graph, vocab

REGIONS_VERSION = 5          # 5: a region over half the map counts as one blob. 4: a one-blob map is refined (see "refining" below), short sibling names. 3: no proper nouns
GRID = 256
PAD = 0.05
MIN_SHARE = 0.01
MIN_MEMBERS = 3
LABEL_WORDS = 3
KEEP_WORDS = 5
SEPARATOR = " \u00b7 "
EXAMPLE_CHARS = 280
SOURCES_PER_REGION = 3
MOSTLY_ONE = 0.8        # a region is "mostly <title>" when this share of its passages comes from one source
# name, sigma factor (x the fine sigma), threshold (fraction of the peak), contour levels (fractions of the peak)
LEVELS: tuple[tuple[str, float, float, tuple[float, ...]], ...] = (
    ("coarse", 2.4, 0.08, (0.08, 0.35)),
    ("fine", 1.0, 0.14, (0.14, 0.4, 0.7)),
)
SIMPLIFY_TOLERANCE = 0.45          # in grid cells
REFINE_FROM = 300                  # a map with at least this many passages always gets a useful set of regions
MIN_REGIONS = 3                    # fewer than this at a level (with REFINE_FROM passages) is refined
DOMINANT = 0.5                     # a region with this share of the passages or more counts as "one blob"
SPECK = 0.03                       # the third largest region must hold at least this share
MIN_COVER = 0.5                    # a refined density result must put at least this share of passages in a region
# (sigma factor, threshold factor) tried after the normal pass: tighter blur, higher threshold
LADDER: tuple[tuple[float, float], ...] = ((0.7, 1.5), (0.5, 2.5), (0.35, 4.0))
SILHOUETTE_SAMPLE = 1500
SEED = 20260101


# ---------------------------------------------------------------------------------------------- marching squares
def marching_squares(grid: np.ndarray, level: float) -> list[list[tuple[float, float]]]:
    """Polylines of the contour `grid == level`, in grid coordinates (x = column, y = row; a vertex sits on a cell edge).

    A cell is inside where grid >= level. Closed contours repeat their first vertex at the end; a contour that reaches
    the edge of the grid is returned open. Saddles are resolved with the cell's centre value, so the result is
    deterministic. An empty grid, or one entirely above or below the level, has no contour.
    """
    g = np.asarray(grid, dtype=np.float64)
    if g.ndim != 2 or g.shape[0] < 2 or g.shape[1] < 2:
        return []
    inside = g >= level
    tl, tr = inside[:-1, :-1], inside[:-1, 1:]
    br, bl = inside[1:, 1:], inside[1:, :-1]
    code = tl * 8 + tr * 4 + br * 2 + bl * 1
    rows, cols = np.nonzero((code != 0) & (code != 15))
    if rows.size == 0:
        return []

    points: dict[tuple, tuple[float, float]] = {}

    def edge_point(key: tuple) -> tuple[float, float]:
        cached = points.get(key)
        if cached is not None:
            return cached
        kind, r, c = key
        if kind == "h":                       # between (r, c) and (r, c + 1)
            a, b = g[r, c], g[r, c + 1]
            t = (level - a) / (b - a) if b != a else 0.5
            point = (c + float(t), float(r))
        else:                                 # between (r, c) and (r + 1, c)
            a, b = g[r, c], g[r + 1, c]
            t = (level - a) / (b - a) if b != a else 0.5
            point = (float(c), r + float(t))
        points[key] = point
        return point

    segments: list[tuple[tuple, tuple]] = []
    for r, c in zip(rows.tolist(), cols.tolist()):
        top, bottom, left, right = ("h", r, c), ("h", r + 1, c), ("v", r, c), ("v", r, c + 1)
        k = int(code[r, c])
        if k in (5, 10):                      # a saddle: two segments
            centre = (g[r, c] + g[r, c + 1] + g[r + 1, c] + g[r + 1, c + 1]) / 4.0 >= level
            if bool(tl[r, c]) == bool(br[r, c]):
                joined = centre == bool(tl[r, c])
                pairs = [(top, right), (bottom, left)] if joined else [(top, left), (right, bottom)]
            else:
                joined = centre == bool(tr[r, c])
                pairs = [(top, left), (right, bottom)] if joined else [(top, right), (left, bottom)]
            segments.extend(pairs)
            continue
        crossing = []
        if tl[r, c] != tr[r, c]:
            crossing.append(top)
        if tr[r, c] != br[r, c]:
            crossing.append(right)
        if br[r, c] != bl[r, c]:
            crossing.append(bottom)
        if bl[r, c] != tl[r, c]:
            crossing.append(left)
        segments.append((crossing[0], crossing[1]))

    adjacent: dict[tuple, list[int]] = {}
    for i, (a, b) in enumerate(segments):
        adjacent.setdefault(a, []).append(i)
        adjacent.setdefault(b, []).append(i)
    used = [False] * len(segments)

    def walk(start: tuple) -> list[tuple]:
        chain = [start]
        key = start
        while True:
            nxt = None
            for i in adjacent.get(key, ()):
                if not used[i]:
                    used[i] = True
                    a, b = segments[i]
                    nxt = b if a == key else a
                    break
            if nxt is None:
                return chain
            chain.append(nxt)
            key = nxt
            if key == start:
                return chain

    lines: list[list[tuple[float, float]]] = []
    for key, owners in adjacent.items():            # open contours first: they start at an edge key with one segment
        if len(owners) == 1 and not used[owners[0]]:
            lines.append([edge_point(k) for k in walk(key)])
    for i, (a, _b) in enumerate(segments):          # whatever is left is a closed loop
        if not used[i]:
            lines.append([edge_point(k) for k in walk(a)])
    return lines


def is_closed(line: list[tuple[float, float]]) -> bool:
    return len(line) > 3 and line[0] == line[-1]


def simplify(line: list[tuple[float, float]], tolerance: float) -> list[tuple[float, float]]:
    """Douglas-Peucker; a closed line stays closed."""
    if len(line) <= 4 or tolerance <= 0:
        return line
    pts = np.asarray(line, dtype=np.float64)
    closed = bool(np.array_equal(pts[0], pts[-1]))
    keep = np.zeros(len(pts), dtype=bool)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    if closed:
        far = int(np.argmax(np.linalg.norm(pts - pts[0], axis=1)))
        if far in (0, len(pts) - 1):
            return line
        keep[far] = True
        stack = [(0, far), (far, len(pts) - 1)]
    while stack:
        lo, hi = stack.pop()
        if hi <= lo + 1:
            continue
        a, b = pts[lo], pts[hi]
        seg = pts[lo + 1:hi]
        ab = b - a
        norm = float(np.hypot(ab[0], ab[1]))
        if norm < 1e-12:
            dist = np.linalg.norm(seg - a, axis=1)
        else:
            dist = np.abs(ab[0] * (seg[:, 1] - a[1]) - ab[1] * (seg[:, 0] - a[0])) / norm
        worst = int(np.argmax(dist))
        if dist[worst] > tolerance:
            mid = lo + 1 + worst
            keep[mid] = True
            stack.append((lo, mid))
            stack.append((mid, hi))
    return [tuple(p) for p in pts[keep].tolist()]


# ---------------------------------------------------------------------------------------------- density and regions
def sigma_for(count: int) -> float:
    """Fine blur in grid cells: wide for a few hundred passages, tight for tens of thousands."""
    return float(min(9.0, max(1.5, 2.2 * (20000.0 / max(count, 1)) ** 0.3)))


class Grid:
    """The square 256 x 256 cells over the padded bounds of a 2D layout."""

    def __init__(self, coords2: np.ndarray, size: int = GRID, pad: float = PAD) -> None:
        lo, hi = coords2.min(axis=0).astype(np.float64), coords2.max(axis=0).astype(np.float64)
        span = float(max(hi[0] - lo[0], hi[1] - lo[1], 1e-6))
        side = span * (1 + 2 * pad)
        centre = (lo + hi) / 2
        self.size = size
        self.x0, self.y0 = float(centre[0] - side / 2), float(centre[1] - side / 2)
        self.cell = side / size
        self.cx = np.clip(((coords2[:, 0] - self.x0) / self.cell).astype(np.int64), 0, size - 1)
        self.cy = np.clip(((coords2[:, 1] - self.y0) / self.cell).astype(np.int64), 0, size - 1)

    def counts(self, mask: np.ndarray | None = None) -> np.ndarray:
        """Passage counts per cell, of the passages in `mask` (all of them by default)."""
        cy, cx = (self.cy, self.cx) if mask is None else (self.cy[mask], self.cx[mask])
        flat = np.bincount(cy * self.size + cx, minlength=self.size * self.size)
        return flat.reshape(self.size, self.size).astype(np.float64)


def _gaussian(counts: np.ndarray, sigma: float) -> np.ndarray:
    from scipy import ndimage  # noqa: PLC0415
    return ndimage.gaussian_filter(counts, sigma=sigma, mode="constant")


def _level_regions(density: np.ndarray, grid: Grid, threshold: float, total: int,
                   limit: int | None = None) -> tuple[np.ndarray, np.ndarray, int]:
    """(cell labels, per-passage region index or -1, number of regions kept). Regions are ordered by size, largest first;
    `limit` keeps only that many of the largest."""
    from scipy import ndimage  # noqa: PLC0415
    peak = float(density.max())
    labels, found = ndimage.label(density >= threshold * peak) if peak > 0 else (np.zeros(density.shape, int), 0)
    raw = labels[grid.cy, grid.cx].astype(np.int64) - 1            # -1 where the cell is below the threshold
    sizes = np.bincount(raw[raw >= 0], minlength=found)
    least = max(MIN_MEMBERS, math.ceil(MIN_SHARE * total))
    order = [int(i) for i in np.argsort(-sizes, kind="stable") if sizes[i] >= least][:limit]
    remap = np.full(found + 1, -1, dtype=np.int64)               # remap[old + 1] = new index; old -1 -> remap[0] = -1
    for new, old in enumerate(order):
        remap[old + 1] = new
    cell_labels = remap[labels]                                  # cell grid with new indices, -1 elsewhere
    return cell_labels, remap[raw + 1], len(order)


def _contours(density: np.ndarray, cell_labels: np.ndarray, grid: Grid, fractions: tuple[float, ...],
              id_offset: int) -> list[dict[str, Any]]:
    peak = float(density.max())
    out: list[dict[str, Any]] = []
    for step, fraction in enumerate(fractions):
        for line in marching_squares(density, fraction * peak):
            region = _line_region(line, cell_labels)
            if region < 0 or len(line) < 4:
                continue
            line = simplify(line, SIMPLIFY_TOLERANCE)
            data = [[round(grid.x0 + (x + 0.5) * grid.cell, 3), round(grid.y0 + (y + 0.5) * grid.cell, 3)]
                    for x, y in line]
            out.append({"region": region + id_offset, "density": step, "closed": is_closed(line), "points": data})
    return out


def _line_region(line: list[tuple[float, float]], cell_labels: np.ndarray) -> int:
    """The region a contour belongs to: the label of the cells around any vertex (the inside cell has one)."""
    h, w = cell_labels.shape
    for x, y in line[:: max(1, len(line) // 8)]:
        for cy in (int(math.floor(y)), int(math.ceil(y))):
            for cx in (int(math.floor(x)), int(math.ceil(x))):
                if 0 <= cy < h and 0 <= cx < w and cell_labels[cy, cx] >= 0:
                    return int(cell_labels[cy, cx])
    return -1


# ---------------------------------------------------------------------------------------------- labels
class Corpus:
    """Content-word counts per passage as a sparse matrix, built once and scored against any partition."""

    def __init__(self, texts: list[str]) -> None:
        from scipy import sparse  # noqa: PLC0415
        vocabulary: dict[str, int] = {}
        surface: Counter = Counter()
        rows: list[int] = []
        cols: list[int] = []
        fold = vocab.fold
        capital: Counter = Counter()       # times a term was written with a capital in the middle of a sentence
        written: Counter = Counter()       # times it was written in a way that tells (that, or in lower case)
        for i, text in enumerate(texts):
            cased = vocab.word_cases(text)
            ws = [w for w, _ in cased]
            surface.update(ws)
            for w, kind in cased:
                if kind == "cap" or kind == "low":
                    written[fold(w)] += 1
                    if kind == "cap":
                        capital[fold(w)] += 1
            for w in ws:
                f = fold(w)
                if len(f) < vocab.MIN_LENGTH or f in vocab.STOP_WORDS:
                    continue
                j = vocabulary.get(f)
                if j is None:
                    j = vocabulary[f] = len(vocabulary)
                rows.append(i)
                cols.append(j)
        self.terms = list(vocabulary)
        n_terms = max(len(self.terms), 1)
        counts = sparse.coo_matrix((np.ones(len(rows), dtype=np.float32), (rows, cols)),
                                   shape=(len(texts), n_terms)).tocsr()
        counts.sum_duplicates()
        self.counts = counts
        binary = counts.copy()
        binary.data[:] = 1.0
        self.binary = binary
        best: dict[str, tuple[int, str]] = {}
        for w, n in surface.items():
            f = fold(w)
            if f in vocabulary and (f not in best or (n, w) > best[f]):
                best[f] = (n, w)
        self.surface = [best.get(t, (0, t))[1] for t in self.terms]
        # names (characters, places): words that are mostly written with a capital in the middle of sentences
        self.proper = np.array([capital[t] >= vocab.PROPER_MIN and capital[t] >= vocab.PROPER_SHARE * written[t]
                                for t in self.terms] + [False], dtype=bool)

    def label(self, assignment: np.ndarray, n_classes: int) -> list[list[str]]:
        """Top words per class (0..n_classes-1) by class-based TF-IDF (see below); passages with assignment -1 form a
        'rest' class, which counts in the database-wide frequencies but is never labelled."""
        from scipy import sparse  # noqa: PLC0415
        if n_classes == 0 or not self.terms:
            return [[] for _ in range(n_classes)]
        klass = np.where(assignment >= 0, assignment, n_classes)
        n = len(klass)
        member = sparse.csr_matrix((np.ones(n, dtype=np.float32), (klass, np.arange(n))), shape=(n_classes + 1, n))
        class_counts = (member @ self.counts).tocsr()
        class_docs = (member @ self.binary).tocsr()
        totals = np.asarray(class_counts.sum(axis=1)).ravel()
        frequency = np.asarray(class_counts.sum(axis=0)).ravel()
        average = float(totals[totals > 0].mean()) if (totals > 0).any() else 1.0
        idf = np.log1p(average / np.maximum(frequency, 1.0))
        sizes = np.bincount(klass, minlength=n_classes + 1)
        out: list[list[str]] = []
        for c in range(n_classes):
            row = class_counts.getrow(c)
            docs = class_docs.getrow(c)
            if row.nnz == 0:
                out.append([])
                continue
            need = max(2.0, 0.02 * sizes[c])
            # class-based TF-IDF, times the share of the term's occurrences that fall in this class: a word that is
            # frequent everywhere ("years") cannot beat one the region owns ("billboard") on frequency alone
            terms = row.indices
            score = row.data / max(totals[c], 1.0) * idf[terms] * (row.data / np.maximum(frequency[terms], 1.0))
            enough = (docs.toarray().ravel()[terms] >= need) & ~self.proper[terms]   # a name is not a theme
            terms, score = terms[enough], score[enough]
            order = np.lexsort((terms, -score))                    # ties by term index: deterministic
            out.append([self.surface[t] for t in terms[order][:KEEP_WORDS]])
        return out


def _tell_apart(regions: list[dict[str, Any]]) -> None:
    """Two regions of one level never share a name. A repeated name falls back to the region's own words (never a chain
    of suffixes), and when those repeat too, to the next words, then a number: "sea" and "sea 2"."""
    taken: Counter = Counter(r["label"] for r in regions)
    if all(n < 2 for n in taken.values()):
        return
    seen: set[str] = set()
    for r in regions:                         # regions come largest first: the largest keeps the plain name
        label = r["label"]
        if label in seen:
            words = r["words"]
            tries = [SEPARATOR.join(words[s:s + LABEL_WORDS]) for s in (0, 1, 2) if words[s:s + LABEL_WORDS]]
            tries = [t for t in tries if t and t not in seen and t not in taken]
            label = tries[0] if tries else label
            n = 2
            base = label
            while label in seen:
                label = f"{base} {n}"
                n += 1
            r["label"] = label
        seen.add(label)


# ---------------------------------------------------------------------------------------------- refining
class Found:
    """One level's regions: per-passage index (-1 outside), how many, outlines and each region's density peak (row, col)."""

    def __init__(self, assign: np.ndarray, found: int, contours: list[dict[str, Any]], peaks: list[tuple[int, int]],
                 sigma: float, threshold: float) -> None:
        self.assign, self.found, self.contours, self.peaks = assign, found, contours, peaks
        self.sigma, self.threshold = sigma, threshold

    def sizes(self) -> np.ndarray:
        return np.bincount(self.assign[self.assign >= 0], minlength=self.found)

    def good(self, count: int) -> bool:
        """Enough regions, none of them most of the map, the third not a speck, and most passages in a region."""
        if count < REFINE_FROM:
            return True
        if self.found < MIN_REGIONS:
            return False
        sizes = self.sizes()
        return bool(sizes.max() < DOMINANT * count and sizes.sum() >= MIN_COVER * count
                    and np.sort(sizes)[-MIN_REGIONS] >= SPECK * count)


def _density_found(counts: np.ndarray, grid: Grid, count: int, sigma: float, threshold: float,
                   fractions: tuple[float, ...], limit: int | None = None) -> Found:
    density = _gaussian(counts, sigma)
    cell_labels, assign, found = _level_regions(density, grid, threshold, count, limit)
    return Found(assign, found, _contours(density, cell_labels, grid, fractions, 0), _peaks(density, cell_labels, found),
                 sigma, threshold)


def _target(count: int, level: str) -> tuple[int, int]:
    """The region counts a refined map aims for: coarse about 3 to 6, fine about 4 to 12, more for bigger maps."""
    top = int(min(12, max(5, round(math.sqrt(count) / 10))))
    return (MIN_REGIONS, max(MIN_REGIONS, top // 2)) if level == "coarse" else (MIN_REGIONS + 1, top)


def _silhouette(points: np.ndarray, labels: np.ndarray) -> float:
    k = int(labels.max()) + 1
    if k < 2:
        return -1.0
    d = np.sqrt(((points[:, None, :] - points[None, :, :]) ** 2).sum(axis=2))
    sizes = np.bincount(labels, minlength=k).astype(np.float64)
    sums = np.stack([d[:, labels == c].sum(axis=1) for c in range(k)], axis=1)
    own = sums[np.arange(len(points)), labels]
    a = own / np.maximum(sizes[labels] - 1, 1)
    other = sums / np.maximum(sizes, 1)[None, :]
    other[np.arange(len(points)), labels] = np.inf
    b = other.min(axis=1)
    s = (b - a) / np.maximum(np.maximum(a, b), 1e-12)
    s[sizes[labels] < 2] = 0.0
    return float(s.mean())


def _kmeans(points: np.ndarray, k: int, init: np.ndarray | None = None) -> tuple[np.ndarray, np.ndarray]:
    from scipy.cluster import vq  # noqa: PLC0415
    if init is None:
        centres, labels = vq.kmeans2(points, k, minit="++", seed=np.random.default_rng(SEED), iter=25, missing="warn")
    else:
        centres, labels = vq.kmeans2(points, init, minit="matrix", iter=12, missing="warn")
    return centres, labels


def _layout_found(coords2: np.ndarray, counts_of: Callable[[np.ndarray], np.ndarray], grid: Grid, count: int,
                  lo: int, hi: int, sigma: float, threshold: float, fractions: tuple[float, ...]) -> Found:
    """Split by the 2D layout itself: seeded k-means with k in [lo, hi] chosen by silhouette on a sample, regions
    ordered by size, tiny ones dropped; each region's outline is drawn from the density of its own passages."""
    pts = np.asarray(coords2, dtype=np.float64)
    rng = np.random.default_rng(SEED)
    sample = pts if count <= SILHOUETTE_SAMPLE else pts[np.sort(rng.choice(count, SILHOUETTE_SAMPLE, replace=False))]
    best, best_score = lo, -2.0
    centres_by_k: dict[int, np.ndarray] = {}
    for k in range(lo, hi + 1):
        centres, labels = _kmeans(sample, k)
        if len(np.unique(labels)) < k:
            continue
        score = _silhouette(sample, labels)
        centres_by_k[k] = centres
        if score > best_score + 1e-9:
            best, best_score = k, score
    init = centres_by_k.get(best)
    centres, labels = _kmeans(pts, best, init) if init is not None else _kmeans(pts, best)
    least = max(MIN_MEMBERS, math.ceil(MIN_SHARE * count))
    sizes = np.bincount(labels, minlength=best)
    order = [int(i) for i in np.argsort(-sizes, kind="stable") if sizes[i] >= least]
    remap = np.full(best, -1, dtype=np.int64)
    for new, old in enumerate(order):
        remap[old] = new
    assign = remap[labels]
    contours: list[dict[str, Any]] = []
    peaks: list[tuple[int, int]] = []
    for k in range(len(order)):
        density = _gaussian(counts_of(assign == k), sigma)
        cell_labels = np.where(density >= threshold * density.max(), k, -1)
        contours.extend(_contours(density, cell_labels, grid, fractions, 0))
        r, c = np.unravel_index(int(np.argmax(density)), density.shape)
        peaks.append((int(r), int(c)))
    return Found(assign, len(order), contours, peaks, sigma, threshold)


def _find_level(coords2: np.ndarray, grid: Grid, counts: np.ndarray, count: int, level: str, fine_sigma: float,
                factor: float, threshold: float, fractions: tuple[float, ...], check: Callable[[], None]) -> Found:
    """The regions of one level: the normal pass, and for a map that comes out as one blob, the refinement."""
    sigma = min(18.0, fine_sigma * factor)
    first = _density_found(counts, grid, count, sigma, threshold, fractions)
    if first.good(count):
        return first
    lo, hi = _target(count, level)
    for sigma_factor, threshold_factor in LADDER:
        check()
        found = _density_found(counts, grid, count, max(0.8, sigma * sigma_factor), min(0.6, threshold * threshold_factor),
                               fractions, limit=hi)
        if found.good(count) and found.found >= lo - 1:
            return found
    check()
    pts = np.asarray(coords2, dtype=np.float64)
    return _layout_found(pts, grid.counts, grid, count, lo, hi, sigma,
                         threshold, fractions)


# ---------------------------------------------------------------------------------------------- the whole build
def _example(coords2: np.ndarray, members: np.ndarray, peak: tuple[float, float],
             pagerank: np.ndarray | None = None) -> int:
    if pagerank is not None:
        return graph.central(members, pagerank)
    d = (coords2[members, 0] - peak[0]) ** 2 + (coords2[members, 1] - peak[1]) ** 2
    return int(members[int(np.argmin(d))])


def build(coords2: np.ndarray, coords3: np.ndarray, texts: list[str], chunk_ids: list[str], source_ids: list[str],
          titles: dict[str, str] | None = None, *, check: Callable[[], None] = lambda: None,
          pagerank: np.ndarray | None = None) -> dict[str, Any]:
    """The regions payload (without status): levels, regions, point_region (fine) and point_region_coarse.
    `pagerank` (one value per passage) picks each region's central passage as its example."""
    count = len(coords2)
    titles = titles or {}
    grid = Grid(np.asarray(coords2, dtype=np.float64))
    counts = grid.counts()
    fine_sigma = sigma_for(count)
    corpus = Corpus(texts)
    many_sources = len(set(source_ids)) > 1
    check()
    levels_out: list[dict[str, Any]] = []
    regions: list[dict[str, Any]] = []
    assignments: dict[str, np.ndarray] = {}
    offset = 0
    for name, factor, threshold, fractions in LEVELS:
        result = _find_level(coords2, grid, counts, count, name, fine_sigma, factor, threshold, fractions, check)
        assign, found, peaks = result.assign, result.found, result.peaks
        words = corpus.label(assign, found)
        contours = [{**c, "region": c["region"] + offset} for c in result.contours]
        for k in range(found):
            members = np.nonzero(assign == k)[0]
            px, py = grid.x0 + (peaks[k][1] + 0.5) * grid.cell, grid.y0 + (peaks[k][0] + 0.5) * grid.cell
            ex = _example(coords2, members, (px, py), pagerank)
            by_source = Counter(source_ids[i] for i in members.tolist())
            top = sorted(by_source.items(), key=lambda kv: (-kv[1], kv[0]))[:SOURCES_PER_REGION]
            label = SEPARATOR.join(words[k][:LABEL_WORDS])
            if top and many_sources and titles.get(top[0][0]) and top[0][1] >= MOSTLY_ONE * len(members):
                label = f"mostly {titles[top[0][0]]}"          # a region that is one book: say so, not a character's name
            regions.append({
                "id": offset + k, "level": name, "parent": None, "size": int(len(members)),
                "share": round(len(members) / count, 4),
                "label": label, "words": words[k],
                "center2": [round(float(v), 4) for v in coords2[members].mean(axis=0)],
                "center3": [round(float(v), 4) for v in coords3[members].mean(axis=0)],
                "peak": [round(px, 4), round(py, 4)],
                "example": {"chunk_id": chunk_ids[ex], "source_id": source_ids[ex],
                            "text": " ".join(texts[ex].split())[:EXAMPLE_CHARS],
                            **({"pagerank": round(float(pagerank[ex]), 8)} if pagerank is not None else {})},
                "sources": [{"source_id": s, "title": titles.get(s, ""), "count": n} for s, n in top],
            })
        _tell_apart([r for r in regions if r["level"] == name])
        levels_out.append({"level": name, "threshold": round(result.threshold, 4), "sigma": round(result.sigma, 3),
                           "contours": contours})
        assignments[name] = np.where(assign >= 0, assign + offset, -1)
        offset += found
        check()
    coarse_regions = [r for r in regions if r["level"] == "coarse"]
    for r in regions:
        if r["level"] == "fine":
            inside = assignments["coarse"][assignments["fine"] == r["id"]]
            inside = inside[inside >= 0]
            r["parent"] = int(np.bincount(inside).argmax()) if len(inside) and coarse_regions else None
    return {"regions_version": REGIONS_VERSION,
            "grid": {"size": GRID, "x0": round(grid.x0, 4), "y0": round(grid.y0, 4), "cell": round(grid.cell, 6)},
            "levels": levels_out, "regions": regions,
            "point_region": assignments["fine"].tolist(), "point_region_coarse": assignments["coarse"].tolist()}


def _peaks(density: np.ndarray, cell_labels: np.ndarray, found: int) -> list[tuple[int, int]]:
    if found == 0:
        return []
    from scipy import ndimage  # noqa: PLC0415
    return [(int(r), int(c)) for r, c in ndimage.maximum_position(density, cell_labels, index=list(range(found)))]
