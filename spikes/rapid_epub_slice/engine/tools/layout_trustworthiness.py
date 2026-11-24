"""Dev tool: how well do PCA and UMAP keep each passage's neighbours? (trustworthiness, k=15, cosine)

    python tools/layout_trustworthiness.py --data-root <speculate data folder>            # lists the databases
    python tools/layout_trustworthiness.py --data-root <speculate data folder> --db edb_xxxx [--sample 4000] [--k 15]

Prints PCA 3D (the Broad spread), UMAP 3D (Similar together) and UMAP 2D. Trustworthiness is 1.0 when the points that
are near in the layout were near in the embeddings. It reads the data folder read-only (it never writes, never takes the
engine's lock), so it is safe beside a running app, but run it on a copy of any database you care about. The same
numbers are the "done" check for the layout: UMAP 3D should beat PCA 3D by at least 0.05 on real data.

It uses the engine's own `wisp_slice.v2.layout.fit`, so what it measures is what the app shows. scikit-learn is needed
(it ships with the engine since the layout was added); the whole measurement is O(n^2), hence --sample for big databases.
"""
from __future__ import annotations

import argparse
import sqlite3
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from wisp_slice.exploration import full_projection  # noqa: E402
from wisp_slice.v2 import layout as layout_mod  # noqa: E402

K = 15
SEED = 1337


def load(data_root: Path, db_id: str) -> tuple[np.ndarray, list[str]]:
    """The database's vectors in global order and its chunk ids, read-only."""
    conn = sqlite3.connect(f"file:{(data_root / 'speculate.sqlite').as_posix()}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    try:
        db = conn.execute("SELECT dimension FROM embedding_db WHERE id=?", (db_id,)).fetchone()
        if db is None:
            raise SystemExit(f"No database {db_id!r} in {data_root}.")
        rows = conn.execute("SELECT id, vector_batch, vector_row FROM chunk WHERE db_id=? ORDER BY global_seq", (db_id,)).fetchall()
    finally:
        conn.close()
    matrix = np.empty((len(rows), db["dimension"]), dtype=np.float32)
    by_batch: dict[str, tuple[list[int], list[int]]] = {}
    for position, r in enumerate(rows):
        slots = by_batch.setdefault(r["vector_batch"], ([], []))
        slots[0].append(position)
        slots[1].append(r["vector_row"])
    for batch, (positions, vrows) in by_batch.items():
        matrix[positions] = np.load(data_root / "vectors" / db_id / f"{batch}.npy", mmap_mode="r")[vrows]
    return matrix, [r["id"] for r in rows]


def measure(matrix: np.ndarray, ids: list[str], *, k: int = K, sample: int | None = None) -> dict[str, float]:
    """Trustworthiness of PCA 3D, UMAP 3D and UMAP 2D for these vectors. With `sample`, a fixed random subset is used."""
    from sklearn.manifold import trustworthiness

    if sample and sample < len(matrix):
        pick = np.sort(np.random.default_rng(SEED).choice(len(matrix), size=sample, replace=False))
        matrix, ids = matrix[pick], [ids[i] for i in pick]
    pca = np.asarray(full_projection(matrix, ids, seed=SEED, cache_key="tool")["coordinates"])
    fitted = layout_mod.fit(matrix)
    score = lambda coords: float(trustworthiness(matrix, coords, n_neighbors=k, metric="cosine"))  # noqa: E731
    return {"passages": len(matrix), "k": k, "pca_3d": score(pca), "umap_3d": score(fitted["umap3"]), "umap_2d": score(fitted["umap2"])}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--data-root", required=True, type=Path, help="the Speculate data folder (it holds speculate.sqlite)")
    parser.add_argument("--db", help="database id; leave out to list them")
    parser.add_argument("--k", type=int, default=K)
    parser.add_argument("--sample", type=int, help="measure on a fixed random subset of this many passages")
    args = parser.parse_args(argv)
    if not args.db:
        conn = sqlite3.connect(f"file:{(args.data_root / 'speculate.sqlite').as_posix()}?mode=ro", uri=True)
        for row in conn.execute("SELECT d.id, d.title, (SELECT COUNT(*) FROM chunk c WHERE c.db_id=d.id) FROM embedding_db d WHERE d.deleted_at IS NULL"):
            print(f"{row[0]}  {row[2]:>7} passages  {row[1]}")
        return 0
    matrix, ids = load(args.data_root, args.db)
    started = time.time()
    result = measure(matrix, ids, k=args.k, sample=args.sample)
    print(f"{result['passages']} passages, k={result['k']}, cosine ({time.time() - started:.0f} s)")
    print(f"  PCA 3D  (Broad spread)      {result['pca_3d']:.3f}")
    print(f"  UMAP 3D (Similar together)  {result['umap_3d']:.3f}   {result['umap_3d'] - result['pca_3d']:+.3f} vs PCA")
    print(f"  UMAP 2D                     {result['umap_2d']:.3f}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
