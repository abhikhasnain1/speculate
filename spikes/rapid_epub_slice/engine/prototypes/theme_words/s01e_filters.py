"""Step 1e: vocabulary filters, name flags, lemmas, and the cost numbers (count, time, disk) for the report."""
import os, sys, json, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from scipy.stats import spearmanr
from common import Embedder, CACHE, QRY, table
from theme import *
from s03b_pool import POOL

V, M, idx = load_vocab("doc")
tot, nm, surf, lem, pos = V["total"], V["is_name"], np.array(V["surface"]), V["lemma"], V["pos"]
bw = V["books_with"]
rng = np.random.default_rng(1)
print("types", len(tot), "tokens", int(tot.sum()))
rows = []
for need in (1, 2, 3, 5, 10):
    m = tot >= need
    rows.append([f">= {need}", int(m.sum()), int((m & ~nm).sum()), int((m & ~nm & (bw >= 2)).sum())])
print(table(rows, ["used at least (in the library)", "types", "of which not a name", "... and in at least 2 books"]))
print("\nname flags: engine heuristic", int(V["proper"].sum()), "| spaCy PROPN>=50% ", int((V["propn_share"] >= .5).sum()), "| either", int(nm.sum()))
isci = [w for w in SCI_SEED if w in set(surf)]
flag = [(int(tot[i]), surf[i], "engine" if V["proper"][i] else "", "spaCy" if V["propn_share"][i] >= .5 else "") for i in np.flatnonzero(nm)]
flag.sort(reverse=True)
print("most-used words flagged as names:", ", ".join(f"{w}({n})" for n, w, a, b in flag[:40]))
sciwords = {"robot", "android", "atom", "electron", "ray", "martian", "planet", "reactor", "venusian", "lunar", "moon", "mars", "earth", "terra", "solar", "robots", "androids", "hologram", "cyborg", "tesla", "asimov", "dune", "kepler", "galaxy"}
print("sci-fi-like words that the name filter removes:", ", ".join(f"{surf[i]}({int(tot[i])}, {'engine' if V['proper'][i] else ''}{'/' if V['proper'][i] and V['propn_share'][i]>=.5 else ''}{'spaCy' if V['propn_share'][i]>=.5 else ''})" for i in np.flatnonzero(nm) if surf[i] in sciwords))
print("same words with engine flag only:", ", ".join(f"{surf[i]}" for i in np.flatnonzero(V["proper"]) if surf[i] in sciwords))
# samples of the low-count end
once = np.flatnonzero((tot == 1) & ~nm); twice = np.flatnonzero((tot == 2) & ~nm)
print("\nrandom 45 words used once:", ", ".join(surf[rng.choice(once, 45, replace=False)]))
print("random 45 words used twice:", ", ".join(surf[rng.choice(twice, 45, replace=False)]))
print("random 30 flagged names:", ", ".join(surf[rng.choice(np.flatnonzero(nm), 30, replace=False)]))
# lemmas: do inflections of a word get the same theme score?
E = Embedder(); contrast = anchor_vec(E, CONTRAST, QRY); P = E.embed(POOL[:12], QRY); a = unit(P.mean(0))
pos_of = {s: j for j, s in enumerate(surf[idx])}
filt = (tot[idx] >= 2) & ~nm[idx]
pairs = [(pos_of[s], pos_of[l]) for s, l in zip(surf, lem) if s != l and s in pos_of and l in pos_of and filt[pos_of[s]] and filt[pos_of[l]]]
x = M[[p[0] for p in pairs]]; y = M[[p[1] for p in pairs]]
print(f"\ninflected form vs its lemma, both in the vocabulary: {len(pairs)} pairs; mean cosine between the two vectors {np.mean((x*y).sum(1)):.3f}; "
      f"Spearman of their raw theme scores {spearmanr(x@a, y@a).correlation:.2f}; of contrast scores {spearmanr(x@a - x@contrast, y@a - y@contrast).correlation:.2f}")
print("distinct lemmas among kept words:", len(set(lem[idx][filt])), "of", int(filt.sum()), "kept forms")
print("pos of kept:", dict(zip(*np.unique(pos[idx][filt], return_counts=True))))
st = json.load(open(CACHE / "vocab_vec" / "stats.json")); print("\nembedding cost:", st)
print("float32 size of the full vocabulary:", round(len(tot) * 768 * 4 / 1e6, 1), "MB; float16:", round(len(tot) * 768 * 2 / 1e6, 1), "MB; library passage vectors:", round(89925 * 768 * 4 / 1e6), "MB")
# query-time costs
S = Scorer(M[filt], E.embed(GENERIC_BANK, QRY), contrast)
t0 = time.perf_counter(); E.embed(["a fresh anchor phrase %d" % time.time()], QRY); t_anchor = time.perf_counter() - t0
t0 = time.perf_counter(); s = S.raw(M, a); t_raw = time.perf_counter() - t0
t0 = time.perf_counter(); s = S.hub_contrast(M, a); t_cal = time.perf_counter() - t0
print(f"anchor embedding {t_anchor*1000:.0f} ms; raw scoring of {len(M)} words {t_raw*1000:.1f} ms; calibrated scoring {t_cal*1000:.0f} ms")
