"""Step 1d: which way of embedding a bare word behaves better? For each variant (bare / doc / query / template) and each way of
embedding the anchor, report spread of the raw closeness, seed-list separation (AUC) and the top words."""
import os, sys, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from scipy.stats import spearmanr
from common import Embedder, QRY, DOC, table
from theme import *

E = Embedder()
res, tops, scores = [], {}, {}
for variant in ("doc", "bare", "query", "template"):
    V, M, idx = load_vocab(variant)
    surf = [V["surface"][i] for i in idx]
    pos_of = {s: j for j, s in enumerate(surf)}
    sci = np.array([pos_of[w] for w in SCI_SEED if w in pos_of]); plain = np.array([pos_of[w] for w in PLAIN_SEED if w in pos_of])
    for aname, prefix in (("query-prefix", QRY), ("doc-prefix", DOC), ("no-prefix", "")):
        a = anchor_vec(E, ["science fiction"], prefix)
        raw = M @ a
        order = np.argsort(-raw)
        scores[(variant, aname)] = dict(zip(idx.tolist(), raw.tolist()))
        res.append([variant, aname, f"{raw.mean():.3f}", f"{raw.std():.3f}", f"{raw[order[0]]:.3f}",
                    f"{auc(raw, sci, plain):.3f}", len(sci), len(plain)])
        tops[(variant, aname)] = [surf[j] for j in order[:15]]
print(table(res, ["word embedded as", "anchor embedded as", "mean cos", "std cos", "max cos", "AUC sci vs plain", "n sci", "n plain"]))
print()
for k, v in tops.items():
    print(k, ", ".join(v))
# agreement between variants (same anchor prefix = query), on the words every variant has
print()
base = scores[("doc", "query-prefix")]
for variant in ("bare", "query", "template"):
    s2 = scores[(variant, "query-prefix")]
    common = sorted(set(base) & set(s2))
    print(f"Spearman doc vs {variant} (query-anchored, {len(common)} words): "
          f"{spearmanr([base[i] for i in common], [s2[i] for i in common]).correlation:.3f}")
