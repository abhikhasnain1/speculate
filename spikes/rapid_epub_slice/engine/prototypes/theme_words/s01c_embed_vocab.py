"""Step 1c: embed the vocabulary four ways and record time and disk size.
variants: bare (no prefix), doc ("search_document: X", what the engine uses for passages), query ("search_query: X"),
template ("search_document: a word: X").  Matrices are saved as float16 .npy under CACHE/vocab_vec/."""
import json, os, pickle, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from common import Embedder, CACHE, DOC, QRY

V = pickle.load(open(CACHE / "vocab.pkl", "rb"))
surface = list(V["surface"])
keep = (V["total"] >= 2) & ~V["is_name"]
out = CACHE / "vocab_vec"; out.mkdir(exist_ok=True)
E = Embedder(batch=128)
stats_path = out / "stats.json"
stats = json.load(open(stats_path)) if stats_path.exists() else {}
variants = {"doc": (DOC, "{}", None), "bare": ("", "{}", keep), "query": (QRY, "{}", keep), "template": (DOC, "a word: {}", keep)}
for name, (prefix, tmpl, mask) in variants.items():
    idx = np.arange(len(surface)) if mask is None else np.flatnonzero(mask)
    texts = [tmpl.format(surface[i]) for i in idx]
    t0 = time.perf_counter(); c0 = E.computed
    M = E.embed(texts, prefix, progress=False)
    dt = time.perf_counter() - t0
    np.save(out / f"{name}.npy", M.astype(np.float16)); np.save(out / f"{name}_idx.npy", idx)
    if name in stats and E.computed - c0 == 0:
        continue           # cached rerun: keep the timing from the run that really embedded them
    stats[name] = {"n": int(len(idx)), "seconds": round(dt, 1), "newly_computed": E.computed - c0,
                   "disk_mb_float16": round((out / f"{name}.npy").stat().st_size / 1e6, 1)}
    print(name, stats[name], flush=True)
    json.dump(stats, open(stats_path, "w"), indent=1)
