"""Step 1e: the word-embedding variants again, now after calibration (contrast, hub-z+contrast), with the 24-phrase pool:
seed-list AUC and the stability of two disjoint 8-phrase anchors (mean top-50 Jaccard over 40 draws). Words are the 27,708 kept words in every variant."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from common import Embedder, QRY, DOC, table, jaccard
from theme import *
from s03b_pool import POOL

E = Embedder()
Vb, _, _ = load_vocab("doc")
rng = np.random.default_rng(9)
P = E.embed(POOL, QRY); bank = E.embed(GENERIC_BANK, QRY); contrast = anchor_vec(E, CONTRAST, QRY)
rows = []
for variant in ("doc", "bare", "query", "template"):
    V, M, idx = load_vocab(variant)
    m = (V["total"][idx] >= 2) & ~V["is_name"][idx]
    Mk, kidx = M[m], idx[m]
    surf = np.array([V["surface"][i] for i in kidx]); pos_of = {s: j for j, s in enumerate(surf)}
    sci = np.array([pos_of[w] for w in SCI_SEED if w in pos_of]); plain = np.array([pos_of[w] for w in PLAIN_SEED if w in pos_of])
    S = Scorer(Mk, bank, contrast)
    ens = unit(P.mean(0))
    for mn in ("raw", "contrast", "hub-z+contrast"):
        f = S.method(mn)
        js, aucs = [], []
        for _ in range(40):
            perm = rng.permutation(len(POOL)); a, b = unit(P[perm[:8]].mean(0)), unit(P[perm[8:16]].mean(0))
            sa, sb = f(Mk, a), f(Mk, b)
            js.append(jaccard(np.argsort(-sa)[:50], np.argsort(-sb)[:50])); aucs.append(auc(sa, sci, plain))
        top = np.argsort(-f(Mk, ens))[:12]
        rows.append([variant, mn, f"{np.mean(aucs):.3f}", f"{np.mean(js):.2f}", ", ".join(surf[top])])
print(table(rows, ["word embedded as", "scoring", "AUC sci vs plain (8-phrase anchors)", "Jaccard of two disjoint 8-phrase anchors, top 50", "top 12 (24-phrase ensemble)"]))
