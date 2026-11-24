"""Step 4: route 2 (keyness of the top results) against route 1 (vocabulary closeness).
The theme is run as a passage search (cosine of every passage vector with the query vector, as the app's search does), the top-N passages
are the selection, and the engine's own weighted log-odds code (wisp_slice.v2.keywords.keyness) ranks the words against the rest."""
import os, sys, pickle
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from scipy.stats import spearmanr
from common import Embedder, Library, QRY, DOC, table, jaccard
from theme import *
from wisp_slice.v2.keywords import keyness

E = Embedder()
L = Library()
V, M, idx = load_vocab("doc")
terms_n = len(V["terms"])
# route 1 on ALL types (so a keyness word that was filtered out of route 1 shows up as "filtered", not "missing")
keep_all = np.zeros(terms_n, bool); keep_all[idx] = True
bank = E.embed(GENERIC_BANK, QRY); contrast = anchor_vec(E, CONTRAST, QRY)
filt = (V["total"][idx] >= 2) & ~V["is_name"][idx]
S = Scorer(M[filt], bank, contrast)
from s03b_pool import POOL
theme = anchor_vec(E, POOL[:12], QRY)
r1_raw = np.full(terms_n, -9.0); r1_cal = np.full(terms_n, -9.0)
r1_raw[idx] = S.raw(M, theme); r1_cal[idx] = S.hub_contrast(M, theme)
ok = np.zeros(terms_n, bool); ok[idx[filt]] = True
surf = V["surface"]

import re
BOIL = re.compile(r'gutenberg|etext|e-text|copyright|transcriber|proofread|public domain|\bpgdp\b|trademark|royalt|license|licence', re.I)
boil = np.array([bool(BOIL.search(t)) for t in L.texts])
pscore = np.where(boil, -9.0, L.matrix @ theme)       # licence / front-matter passages are left out of the selection
print('licence-like passages left out:', int(boil.sum()))
order = np.argsort(-pscore)
counts = V["counts"].tocsr(); total = np.asarray(counts.sum(axis=0)).ravel().astype(np.float64)
print(f"passage search 'science fiction' ensemble: top passage cosine {pscore[order[0]]:.3f}, #1000 {pscore[order[999]]:.3f}, median {np.median(pscore):.3f}")
src_top = {}
for i in order[:1000]:
    src_top[L.title_of_row(i)] = src_top.get(L.title_of_row(i), 0) + 1
print("books with most of the top 1000 passages:", sorted(src_top.items(), key=lambda kv: -kv[1])[:8])

out = {}
for N in (300, 1000, 3000):
    rows = np.zeros(len(L.texts), np.float32); rows[order[:N]] = 1
    selected = np.asarray(counts.T @ rows, dtype=np.float64).ravel()
    z, over = keyness(selected, total)
    keep = np.flatnonzero(over & (selected >= 2) & (z > 0) & ~V["is_name"])
    ranked = keep[np.lexsort((keep, -z[keep]))]
    out[N] = ranked
    print(f"N={N}: keyness words returned {len(ranked)}; top 25: " + ", ".join(surf[j] for j in ranked[:25]))
K = out[1000]
top = 100
r1 = [j for j in np.argsort(-np.where(ok, r1_cal, -9))[:top]]
r1raw = [j for j in np.argsort(-np.where(ok, r1_raw, -9))[:top]]
kk = list(K[:top])
print(f"\nTop-{top}: Jaccard(keyness N=1000, route-1 calibrated) = {jaccard(r1, kk):.2f}; vs route-1 raw = {jaccard(r1raw, kk):.2f}; "
      f"calibrated vs raw = {jaccard(r1, r1raw):.2f}")
both = [j for j in kk if j in set(r1)]
print("in both (calibrated route-1 top 100 and keyness top 100):", ", ".join(surf[j] for j in both))
print("only keyness:", ", ".join(surf[j] for j in kk if j not in set(r1))[:900])
print("only route 1 (calibrated):", ", ".join(surf[j] for j in r1 if j not in set(kk))[:900])
# where does each route rank the other's top words?
rk1 = np.empty(terms_n, int); rk1[np.argsort(-np.where(ok, r1_cal, -9))] = np.arange(terms_n)
print("\nkeyness top-30 words and their route-1 calibrated rank (of %d kept words):" % ok.sum())
print(", ".join(f"{surf[j]}:{rk1[j]+1}" for j in kk[:30]))
rkk = np.full(terms_n, 10**6); rkk[K] = np.arange(len(K))
print("route-1 top-30 words: keyness rank (blank = not over-represented/too rare):")
print(", ".join(f"{surf[j]}:{rkk[j]+1 if rkk[j] < 10**6 else '-'}" for j in r1[:30]))
# one-offs: words used once or twice in the library that route 1 puts in its top 300, and how many keyness could ever find
rare = [j for j in np.argsort(-np.where(ok | (V['total'] >= 1), np.where(keep_all, r1_cal, -9), -9))[:300] if V["total"][j] <= 3]
print("\nroute-1 words in the calibrated top 300 over ALL types (incl. used once) with total count <= 3:",
      ", ".join(f"{surf[j]}({int(V['total'][j])})" for j in np.argsort(-np.where(keep_all, r1_cal, -9))[:300] if V["total"][j] <= 3 and not V["is_name"][j]))
print("(keyness needs >=2 in the selection by default, so it cannot return a word used once.)")
rho = spearmanr(r1_cal[idx[filt]], z[idx[filt]]).correlation
print(f"Spearman correlation of route-1 calibrated score and keyness z (N=3000) over all kept words: {rho:.2f}")
