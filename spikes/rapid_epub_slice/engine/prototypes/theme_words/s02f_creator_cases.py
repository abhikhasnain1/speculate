"""Step 2f: the quick-test cases again (globule/drop, plasma sword/sword) with the recommended set-up: a 12-phrase anchor and a contrast anchor,
raw versus calibrated, as score and as percentile among 17,295 ordinary noun phrases from the library."""
import os, sys, pickle
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from common import Embedder, CACHE, QRY, DOC, table
from theme import *
from s03b_pool import POOL

E = Embedder(); V, M, idx = load_vocab("doc")
filt = (V["total"][idx] >= 2) & ~V["is_name"][idx]
bank = E.embed(GENERIC_BANK, QRY); contrast = anchor_vec(E, CONTRAST, QRY)
S = Scorer(M[filt], bank, contrast)
phr = pickle.load(open(CACHE / "phrase_bank.pkl", "rb")); PB = E.embed(phr, DOC)
cases = [("a globule of liquid", "a drop of water"), ("plasma sword", "sword"), ("plasma sword", "wooden sword"), ("a plasma rifle", "a hunting rifle"),
         ("a beaker of liquid", "a glass of water"), ("a ray gun", "a pistol"), ("a time machine", "a grandfather clock"), ("a laser beam", "a beam of sunlight")]
flat = [p for c in cases for p in c]; X = E.embed(flat, DOC)
for aname, a in (("1 phrase: 'science fiction'", anchor_vec(E, ["science fiction"], QRY)), ("12-phrase anchor", anchor_vec(E, POOL[:12], QRY))):
    print(f"\n### {aname}")
    rows = []
    for k in ("raw", "contrast", "hub-z+contrast", "centred"):
        f = S.method(k); sb = f(PB, a); sx = f(X, a)
        pct = lambda v: 100.0 * (sb < v).mean()
        for i, (p, q) in enumerate(cases):
            sp, sq = sx[2 * i], sx[2 * i + 1]
            rows.append([k, f"{p} vs {q}", f"{sp:+.3f} vs {sq:+.3f}", f"p{pct(sp):.0f} vs p{pct(sq):.0f}", "right" if sp > sq else "WRONG"])
    print(table(rows, ["scoring", "pair", "scores", "percentile in the phrase bank", "on-theme phrase higher?"]))
