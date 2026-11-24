"""Step 3: stability across wordings. Four wordings of the theme (as query phrases), a phrase ensemble, and anchoring by
example passages (invented here, six sci-fi and six plain, like a person ticking "like these / not those").
For raw and calibrated scores: Jaccard and rank-biased overlap (RBO) of the top 50 between all pairs, the words that stay
in every top 50, and the words that jump (top 50 for one wording, far down for another)."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from common import Embedder, QRY, DOC, table, rbo, jaccard
from theme import *

METHODS = ["raw", "hub-z+contrast"]
E = Embedder()
V, M, idx = load_vocab("doc")
keep_mask = (V["total"][idx] >= 2) & ~V["is_name"][idx]
Mk, kidx = M[keep_mask], idx[keep_mask]
surf = np.array([V["surface"][i] for i in kidx])
bank = E.embed(GENERIC_BANK, QRY)
contrast = anchor_vec(E, CONTRAST, QRY)
S = Scorer(Mk, bank, contrast)

anchors = {name: anchor_vec(E, [text], QRY) for name, text in THEME_WORDINGS.items()}
anchors["ensemble of 4"] = anchor_vec(E, list(THEME_WORDINGS.values()), QRY)
ex_pos = E.embed(EXAMPLE_SCI, DOC).mean(0)
ex_neg = E.embed(EXAMPLE_PLAIN, DOC).mean(0)
anchors["6 example passages"] = ex_pos / np.linalg.norm(ex_pos)
anchors["6 examples minus 6 plain"] = unit(ex_pos - ex_neg)
names = list(anchors)
TOP = 50
for method in METHODS:
    f = S.method(method)
    sc = {n: f(Mk, a) for n, a in anchors.items()}
    rank = {n: np.empty(len(surf), int) for n in names}
    for n in names:
        rank[n][np.argsort(-sc[n])] = np.arange(len(surf))
    top = {n: list(np.argsort(-sc[n])[:TOP]) for n in names}
    print(f"\n=== {method} ===")
    print("Jaccard of top-50 (row vs column)")
    print(table([[a] + [f"{jaccard(top[a], top[b]):.2f}" for b in names] for a in names], ["anchor"] + names))
    print("\nRBO (p=0.9) of top-50")
    print(table([[a] + [f"{rbo(top[a], top[b]):.2f}" for b in names] for a in names], ["anchor"] + names))
    wordings = list(THEME_WORDINGS)
    core = set(top[wordings[0]])
    for n in wordings[1:]:
        core &= set(top[n])
    print(f"\nin the top 50 of ALL four phrase wordings ({len(core)}):", ", ".join(surf[j] for j in sorted(core, key=lambda j: rank[wordings[0]][j])))
    core_all = set(core)
    for n in names[4:]:
        core_all &= set(top[n])
    print(f"in the top 50 of all {len(names)} anchors incl. examples ({len(core_all)}):", ", ".join(surf[j] for j in sorted(core_all, key=lambda j: rank[wordings[0]][j])))
    # jumpers: top 50 for some wording, rank beyond 1000 in another wording
    union = set().union(*[set(top[n]) for n in wordings])
    jump = []
    for j in union:
        rs = [rank[n][j] for n in wordings]
        if max(rs) - min(rs) >= 1000:
            jump.append((max(rs) - min(rs), surf[j], {n: int(rank[n][j]) + 1 for n in wordings}))
    jump.sort(reverse=True)
    print(f"\nwords in some wording's top 50 but >=1000 ranks lower in another ({len(jump)} of {len(union)}):")
    for d, w, rs in jump[:15]:
        print(f"   {w}: " + ", ".join(f"{k}={v}" for k, v in rs.items()))
    # how many of the wordings' union are in the ensemble's top 50
    e = set(top["ensemble of 4"])
    print(f"ensemble top-50 words that are in >=3 of 4 wording top-50s: {len([j for j in e if sum(j in top[n] for n in wordings) >= 3])}/50")
    # ensemble top 40 list for the record
    print("ensemble top 40:", ", ".join(surf[j] for j in top["ensemble of 4"][:40]))
    print("examples-only top 40:", ", ".join(surf[j] for j in top["6 example passages"][:40]))
    print("examples minus plain top 40:", ", ".join(surf[j] for j in top["6 examples minus 6 plain"][:40]))
    # rank stability per word = std of log rank across wordings
    lr = np.log10(np.stack([rank[n] + 1 for n in wordings]))
    spread = lr.max(0) - lr.min(0)
    ens_top = np.argsort(-sc["ensemble of 4"])[:200]
    print(f"in the ensemble's top 200: median rank spread across wordings = {10**np.median(spread[ens_top]):.1f}x, "
          f"share with spread under 3x: {(10**spread[ens_top] < 3).mean():.2f}")
