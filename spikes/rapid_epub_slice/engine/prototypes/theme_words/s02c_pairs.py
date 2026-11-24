"""Step 2c: which calibration gets sci-fi / mundane PHRASE pairs the right way round?
30 hand-made pairs (an on-theme phrase and its everyday counterpart; the author's judgement). For each scoring method and anchor:
share of pairs where the on-theme phrase scores higher, and the average gap in phrase-bank standard deviations.
This is the 'globule vs drop' and 'plasma sword vs sword' problem measured on 30 cases instead of 2."""
import os, sys, pickle
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from common import Embedder, CACHE, QRY, DOC, table
from theme import *

PAIRS = [("plasma sword", "wooden sword"), ("a ray gun", "a pistol"), ("a spaceship", "a sailing ship"), ("a time machine", "a grandfather clock"),
         ("an android", "a servant"), ("a force field", "a wooden fence"), ("a globule of liquid", "a drop of water"), ("a laser beam", "a beam of sunlight"),
         ("a robot", "a farmhand"), ("a hologram", "a painting"), ("a cryogenic chamber", "a cold cellar"), ("the airlock", "the front door"),
         ("a warp drive", "a steam engine"), ("an alien creature", "a wild animal"), ("a space station", "a train station"), ("a teleporter", "a carriage"),
         ("a neural implant", "a hearing trumpet"), ("the colony ship", "the merchant ship"), ("an antigravity belt", "a leather belt"),
         ("a plasma rifle", "a hunting rifle"), ("the starship's bridge", "the captain's cabin"), ("nanotechnology", "carpentry"), ("a cyborg", "a soldier"),
         ("the reactor core", "the kitchen stove"), ("a mind-reading device", "a pocket watch"), ("an orbital habitat", "a country cottage"),
         ("synthetic flesh", "soft wool"), ("a death ray", "a thunderstorm"), ("a stellar map", "a road map"), ("a quantum computer", "an abacus")]
E = Embedder()
V, M, idx = load_vocab("doc")
filt = (V["total"][idx] >= 2) & ~V["is_name"][idx]
bank = E.embed(GENERIC_BANK, QRY); contrast = anchor_vec(E, CONTRAST, QRY)
S = Scorer(M[filt], bank, contrast)
phrases = pickle.load(open(CACHE / "phrase_bank.pkl", "rb"))
PB = E.embed(phrases, DOC)
A = E.embed([p[0] for p in PAIRS], DOC); B = E.embed([p[1] for p in PAIRS], DOC)
ex_pos = E.embed(EXAMPLE_SCI, DOC).mean(0); ex_neg = E.embed(EXAMPLE_PLAIN, DOC).mean(0)
anchors = {"'science fiction' alone": anchor_vec(E, ["science fiction"], QRY),
           "ensemble of 4 wordings": anchor_vec(E, list(THEME_WORDINGS.values()), QRY),
           "'science fiction' as a document": anchor_vec(E, ["science fiction"], DOC),
           "6 example passages": unit(ex_pos), "6 examples minus 6 plain": unit(ex_pos - ex_neg)}
rows = []
for an, a in anchors.items():
    for mn in ("raw", "centred", "contrast", "hub-z", "hub-z+contrast"):
        f = S.method(mn)
        sa, sb, sbank = f(A, a), f(B, a), f(PB, a)
        sd = sbank.std()
        rows.append([an, mn, f"{(sa > sb).mean()*100:.0f} %", f"{(sa - sb).mean()/sd:+.2f}", f"{(sa - sb)[:7].mean()/sd:+.2f}"])
print(table(rows, ["anchor", "method", "pairs the right way round (of 30)", "mean gap (phrase-bank SDs)", "gap, first 7 pairs"]))
# the wrong-way pairs for the ensemble anchor with the best method
a = anchors["ensemble of 4 wordings"]
for mn in ("raw", "contrast", "hub-z+contrast"):
    f = S.method(mn); sa, sb = f(A, a), f(B, a)
    print(f"\n{mn}: wrong way round:", "; ".join(f"{PAIRS[i][0]} vs {PAIRS[i][1]} ({sa[i]-sb[i]:+.2f})" for i in np.flatnonzero(sa <= sb)))
