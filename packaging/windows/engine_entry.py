"""PyInstaller entry point; keep package-relative imports intact."""
from multiprocessing import freeze_support


def layout_self_test(result_path: str) -> int:
    """`--self-test-layout <result.json>`: import UMAP's stack and run a tiny fit through the engine's own layout code.

    The release smoke runs this against the frozen engine, so a build that did not freeze umap, numba, pynndescent or
    scikit-learn (they are imported lazily, only when a layout job runs) fails there instead of in a user's Observe.
    The engine is a windowed program with no console, so the outcome goes to a file, not to stdout.
    """
    import json
    import traceback
    try:
        import numba
        import numpy as np
        import sklearn
        import umap
        from wisp_slice.v2 import layout
        points = np.random.RandomState(layout.SEED).normal(size=(60, 8)).astype(np.float32)
        out = layout.fit(points)
        assert out["umap3"].shape == (60, 3) and out["umap2"].shape == (60, 2), "unexpected layout shape"
        assert np.isfinite(out["umap3"]).all() and np.isfinite(out["umap2"]).all(), "layout is not finite"
        result = {"ok": True, "umap": umap.__version__, "numba": numba.__version__, "sklearn": sklearn.__version__,
                  "n_neighbors": layout.N_NEIGHBORS, "seed": layout.SEED}
    except BaseException:
        result = {"ok": False, "error": traceback.format_exc()}
    with open(result_path, "w", encoding="utf-8") as handle:
        json.dump(result, handle)
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    freeze_support()
    import sys
    if len(sys.argv) == 3 and sys.argv[1] == "--self-test-layout":
        raise SystemExit(layout_self_test(sys.argv[2]))
    from wisp_slice.runtime_entry import main
    raise SystemExit(main())
