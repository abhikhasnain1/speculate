"""Step 3b: how many anchors does a theme need, and are passage-based anchors steadier than phrases?
(1) A pool of 24 differently worded sci-fi phrases. For m = 1, 2, 4, 8, 12 phrases: draw two DISJOINT random sets of m phrases, build one anchor from each
    (mean of the embedded phrases) and measure how much their top-50 / top-100 word lists overlap (average over 60 draws). If two independent
    sets of m phrases agree, the list is not an accident of the wording.
(2) Anchors made from the library's own passages: the centroid of the top-N passages of a phrase search. Same overlap measure across the four
    original wordings, plus the sci vs plain seed-list separation (AUC) for every anchor type."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from common import Embedder, Library, QRY, DOC, table, rbo, jaccard
from theme import *

POOL = ["science fiction", "sci-fi", "speculative fiction", "a story set in the future with advanced technology", "space travel and starships",
        "robots and artificial intelligence", "aliens and other worlds", "a scientist invents a strange machine", "time travel", "a futuristic society",
        "interplanetary adventure", "technology changes human life", "a spaceship crew explores an unknown planet",
        "genetic engineering and the future of humanity", "an alien invasion of earth", "life on Mars", "a world after a global catastrophe",
        "computers and the digital world", "advanced technology and scientific discovery", "a story about the far future", "a dystopian future society",
        "inventions of the future", "science fantasy adventure on another planet", "extraterrestrial life"]
E = Embedder(); L = Library()
V, M, idx = load_vocab("doc")
filt = (V["total"][idx] >= 2) & ~V["is_name"][idx]
Mk, kidx = M[filt], idx[filt]
surf = np.array([V["surface"][i] for i in kidx])
pos_of = {s: j for j, s in enumerate(surf)}
sci = np.array([pos_of[w] for w in SCI_SEED if w in pos_of]); plain = np.array([pos_of[w] for w in PLAIN_SEED if w in pos_of])
bank = E.embed(GENERIC_BANK, QRY); contrast = anchor_vec(E, CONTRAST, QRY)
S = Scorer(Mk, bank, contrast)
P = E.embed(POOL, QRY)                       # unit vectors, query prefix
rng = np.random.default_rng(5)
def top(scores, n): return list(np.argsort(-scores)[:n])
rows = []
for mname in ("raw", "contrast", "hub-z+contrast"):
    f = S.method(mname)
    for m in (1, 2, 4, 8, 12):
        j50, j100, r50, aucs = [], [], [], []
        for _ in range(60):
            perm = rng.permutation(len(POOL)); a = perm[:m]; b = perm[m:2 * m]
            va, vb = unit(P[a].mean(0)), unit(P[b].mean(0))
            sa, sb = f(Mk, va), f(Mk, vb)
            ta, tb = top(sa, 100), top(sb, 100)
            j50.append(jaccard(ta[:50], tb[:50])); j100.append(jaccard(ta, tb)); r50.append(rbo(ta[:50], tb[:50]))
            aucs.append(auc(sa, sci, plain))
        rows.append([mname, m, f"{np.mean(j50):.2f}", f"{np.mean(j100):.2f}", f"{np.mean(r50):.2f}", f"{np.mean(aucs):.3f}"])
print("(1) two disjoint random sets of m phrases from the pool of 24: agreement of their word lists")
print(table(rows, ["scoring", "phrases per anchor (m)", "Jaccard top 50", "Jaccard top 100", "RBO top 50", "AUC sci vs plain (seed lists)"]))
# the full-pool ensemble, and a words list that every random 12-phrase half agrees on
full = unit(P.mean(0))
for mname in ("raw", "contrast", "hub-z+contrast"):
    f = S.method(mname)
    counts = np.zeros(len(surf))
    for _ in range(200):
        a = rng.permutation(len(POOL))[:12]
        counts[top(f(Mk, unit(P[a].mean(0))), 50)] += 1
    stable = np.argsort(-counts)[:40]
    print(f"\n{mname}: words in the top 50 of the most random 12-phrase anchors (out of 200 draws):", ", ".join(f"{surf[j]} {int(counts[j])}" for j in stable))
    print(f"   full 24-phrase ensemble, top 40:", ", ".join(surf[top(f(Mk, full), 40)]))

# (2) passage anchors
def passage_anchor(q, n):
    qv = anchor_vec(E, [q], QRY)
    sc = L.matrix @ qv
    o = np.argsort(-sc)[:n]
    return unit(L.matrix[o].mean(0))
W = list(THEME_WORDINGS.values())
res = {}
for n in (200, 1000):
    cs = {w: passage_anchor(w, n) for w in W}
    cc = {w: passage_anchor(c, n) for w, c in zip(W, CONTRAST * 1)} if False else None
    ccent = unit(np.mean([passage_anchor(c, n) for c in CONTRAST], axis=0))
    for kind in ("raw", "minus contrast passages"):
        sc = {w: (Mk @ cs[w]) if kind == "raw" else (Mk @ cs[w] - Mk @ ccent) for w in W}
        tops = {w: top(sc[w], 50) for w in W}
        pairs = [(a, b) for i, a in enumerate(W) for b in W[i + 1:]]
        jm = np.mean([jaccard(tops[a], tops[b]) for a, b in pairs]); rm = np.mean([rbo(tops[a], tops[b]) for a, b in pairs])
        aucm = np.mean([auc(sc[w], sci, plain) for w in W])
        common = set(tops[W[0]])
        for w in W[1:]: common &= set(tops[w])
        res[(n, kind)] = (jm, rm, aucm, common, sc, tops)
        print(f"\n(2) centroid of the top {n} passages per wording, {kind}: mean pairwise Jaccard top-50 {jm:.2f}, RBO {rm:.2f}, AUC {aucm:.3f}; in all 4 top-50s: {len(common)}")
        print("    ", ", ".join(surf[j] for j in tops[W[0]][:30]))
single = [Mk @ anchor_vec(E, [w], QRY) for w in W]
print("\nfor comparison, single-phrase anchors raw: mean pairwise Jaccard top-50 =",
      f"{np.mean([jaccard(top(a,50), top(b,50)) for i,a in enumerate(single) for b in single[i+1:]]):.2f}", "AUC", f"{np.mean([auc(s, sci, plain) for s in single]):.3f}")
