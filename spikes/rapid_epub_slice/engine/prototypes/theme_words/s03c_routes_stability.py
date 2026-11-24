"""Step 3c: stability of the THREE routes (bare-word closeness, contextual closeness, keyness of the top passages) and of their combination,
measured the same way: two disjoint random sets of m phrases from the pool of 24, top-50 overlap, averaged over 40 draws.
Also the boilerplate share: how many passages are licence / front-matter text, and how many of the top-1000 'science fiction' passages are."""
import os, sys, re
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from common import Embedder, Library, QRY, table, jaccard, rbo
from theme import *
from s03b_pool import POOL
from wisp_slice.v2.keywords import keyness

E = Embedder(); L = Library()
V, M, idx = load_vocab("doc")
B = V["binary"].tocsr().astype(np.float32); n_w = np.asarray(B.sum(axis=0)).ravel()
counts = V["counts"].tocsr(); total = np.asarray(counts.sum(axis=0)).ravel().astype(np.float64)
nt = len(V["terms"]); surf = np.array(V["surface"])
ok = (V["total"] >= 2) & ~V["is_name"] & (n_w >= 3)
okidx = np.zeros(nt, bool); okidx[idx] = True; ok &= okidx
bank = E.embed(GENERIC_BANK, QRY); contrast = anchor_vec(E, CONTRAST, QRY)
filt = (V["total"][idx] >= 2) & ~V["is_name"][idx]
S = Scorer(M[filt], bank, contrast)
src = np.array([L.source_order.index(s) for s in L.source_ids])
P = E.embed(POOL, QRY)
BOIL = re.compile(r"gutenberg|etext|e-text|copyright|transcriber|proofread|distributed proofreading|public domain|\bpgdp\b|trademark|royalt|license|licence", re.I)
boil = np.array([bool(BOIL.search(t)) for t in L.texts])
print(f"passages that look like licence / front matter: {boil.sum()} of {len(boil)} ({100*boil.mean():.2f} %)")
full = unit(P.mean(0)); ps = L.matrix @ full
top1000 = np.argsort(-ps)[:1000]
print(f"... but among the top 1000 passages for the 24-phrase 'science fiction' anchor: {boil[top1000].sum()} ({100*boil[top1000].mean():.1f} %); in the top 100: {boil[np.argsort(-ps)[:100]].sum()}")
def r1(a): return np.where(okidx[:nt], 0, 0) if False else None
def route1(a):
    s = np.full(nt, -9.0); s[idx] = S.contrast_diff(M, a); return np.where(ok, s, -9.0)
def route3(a, mask=None):
    c = L.matrix @ a - L.matrix @ contrast
    bm = np.bincount(src, weights=c) / np.bincount(src); c = c - bm[src]
    s = (B.T @ c + 5.0 * c.mean()) / (n_w + 5.0)
    return np.where(ok, s, -9.0)
def zz(x): v = x[ok]; return np.where(ok, (x - v.mean()) / v.std(), -9.0)
def route2(a, N=1000, drop_boiler=False):
    sc = L.matrix @ a
    if drop_boiler: sc = np.where(boil, -9, sc)
    rows = np.zeros(len(L.texts), np.float32); rows[np.argsort(-sc)[:N]] = 1
    sel = np.asarray(counts.T @ rows, dtype=np.float64).ravel()
    z, over = keyness(sel, total)
    return np.where(ok & over & (sel >= 2), z, -9.0)
rng = np.random.default_rng(21)
rows = []
routes = {"bare word (contrast)": route1, "contextual (lift)": route3, "keyness of top-1000 passages": route2,
          "keyness, licence passages dropped": lambda a: route2(a, 1000, True), "word + contextual (z sum)": lambda a: zz(route1(a)) + zz(route3(a))}
for m in (4, 8, 12):
    for name, f in routes.items():
        j = []; r = []
        for _ in range(40):
            perm = rng.permutation(len(POOL)); a, b = unit(P[perm[:m]].mean(0)), unit(P[perm[m:2 * m]].mean(0))
            ta, tb = list(np.argsort(-f(a))[:50]), list(np.argsort(-f(b))[:50])
            j.append(jaccard(ta, tb)); r.append(rbo(ta, tb))
        rows.append([m, name, f"{np.mean(j):.2f}", f"{np.mean(r):.2f}"])
print(table(rows, ["phrases per anchor", "route", "Jaccard top 50 (two disjoint anchors)", "RBO top 50"]))
for name, f in routes.items():
    s = f(full)
    print(f"\n{name}, 24-phrase anchor, top 30:", ", ".join(surf[np.argsort(-s)[:30]]))
