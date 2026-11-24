"""Step 2: calibration. Raw closeness to "science fiction" versus several calibrations, for words and for the
globule/drop and plasma-sword/sword phrase pairs.

Calibrations compared (all computed on the kept vocabulary: used >= 2 times, not a name):
  raw       cosine(word, theme)                                  -> the ranking the quick test used
  z / pct   z-score or percentile of raw against all kept words  -> same ranking as raw (monotone); only changes the display
  centred   cosine after removing the vocabulary's mean vector    -> removes the shared direction all word vectors have
  contrast  raw(theme) - raw(contrast anchors)                    -> "more sci-fi than realist fiction"
  hub-z     (raw(theme) - mean raw over a generic bank of 104 themes) / its std   -> per-word baseline: a word close to everything is penalised
  centred+contrast, hub+contrast  (combinations)
"""
import os, sys, pickle
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from common import Embedder, Library, CACHE, QRY, DOC, table
from theme import *

VARIANT, APREFIX = "doc", QRY
E = Embedder()
V, M, idx = load_vocab(VARIANT)
keep_mask = (V["total"][idx] >= 2) & ~V["is_name"][idx]
Mk, kidx = M[keep_mask], idx[keep_mask]
surf = [V["surface"][i] for i in kidx]
pos_of = {s: j for j, s in enumerate(surf)}
sci = np.array([pos_of[w] for w in SCI_SEED if w in pos_of]); plain = np.array([pos_of[w] for w in PLAIN_SEED if w in pos_of])
print(f"kept words {len(surf)}; seed sci {len(sci)}/{len(SCI_SEED)}, plain {len(plain)}/{len(PLAIN_SEED)}")
missing = [w for w in SCI_SEED + PLAIN_SEED if w not in pos_of]
print("seed words not in kept vocabulary:", missing)

theme = anchor_vec(E, ["science fiction"], APREFIX)
contrast = anchor_vec(E, CONTRAST, APREFIX)
bank = E.embed(GENERIC_BANK, APREFIX)                      # 104 x 768 (already unit length)
mu = Mk.mean(axis=0)

def unit(x): return x / np.linalg.norm(x, axis=-1, keepdims=True)
Mc = unit(Mk - mu)
methods = {}
raw = Mk @ theme
methods["raw"] = raw
methods["centred"] = Mc @ unit(theme - mu)
methods["contrast"] = raw - Mk @ contrast
B = Mk @ bank.T                                           # words x bank
methods["hub-sub"] = raw - B.mean(axis=1)
methods["hub-z"] = (raw - B.mean(axis=1)) / (B.std(axis=1) + 1e-9)
methods["centred+contrast"] = Mc @ unit(theme - mu) - Mc @ unit(contrast - mu)
methods["hub-z+contrast"] = methods["hub-z"] + zs(methods["contrast"])
rows = []
for k, s in methods.items():
    o = np.argsort(-s)
    rows.append([k, f"{auc(s, sci, plain):.3f}", ", ".join(surf[j] for j in o[:14])])
print(table(rows, ["method", "AUC sci vs plain", "top 14 words"]))
print("\nNote: z-score and percentile of raw give exactly the raw ranking (AUC identical).")
print(f"raw: mean {raw.mean():.3f} std {raw.std():.3f}; 99th percentile {np.percentile(raw, 99):.3f}; median {np.median(raw):.3f}")
# How much of the raw top 200 is explained by 'hubness' (words close to everything)?
hub = B.mean(axis=1)
o = np.argsort(-raw)[:200]
print(f"mean closeness to the generic bank: all words {hub.mean():.3f}; raw top-200 {hub[o].mean():.3f}; sci seed {hub[sci].mean():.3f}; plain seed {hub[plain].mean():.3f}")
print("correlation(raw, hub):", float(np.corrcoef(raw, hub)[0, 1]))
print("words with the highest hubness (closest to everything):", ", ".join(surf[j] for j in np.argsort(-hub)[:15]))

# ---- phrases: the quick-test cases -------------------------------------------------------------------
import spacy
bankfile = CACHE / "phrase_bank.pkl"
if bankfile.exists():
    phrases = pickle.load(open(bankfile, "rb"))
else:
    L = Library(); nlp = spacy.load("en_core_web_sm", disable=["ner"])
    rng = np.random.default_rng(7)
    sample = rng.choice(len(L.texts), 4000, replace=False)
    seen = set(); phrases = []
    for doc in nlp.pipe([L.texts[i] for i in sample], batch_size=200):
        for nc in doc.noun_chunks:
            t = " ".join(x.text for x in nc if not x.is_space).lower().strip()
            if 2 <= len(t.split()) <= 4 and t not in seen and t.replace(" ", "").replace("'", "").replace("-", "").isalpha():
                seen.add(t); phrases.append(t)
    pickle.dump(phrases, open(bankfile, "wb"))
print(f"\nphrase bank (noun chunks from 4000 random passages): {len(phrases)}")
PB = E.embed(phrases, DOC)
test = ["a globule of liquid", "a drop of water", "plasma sword", "sword", "a sword", "plasma", "a plasma rifle", "a wooden sword",
        "a spaceship", "a horse", "a kitchen table", "an ordinary glass of water", "a ray gun", "a time machine", "a love letter",
        "a beaker of liquid", "a droplet", "a blob of fluid"]
T = E.embed(test, DOC)
def phrase_methods(X):
    r = X @ theme
    Bx = X @ bank.T
    return {"raw": r, "contrast": r - X @ contrast, "hub-z": (r - Bx.mean(1)) / (Bx.std(1) + 1e-9), "hub-sub": r - Bx.mean(1),
            "centred": unit(X - mu) @ unit(theme - mu)}
pm_bank, pm_test = phrase_methods(PB), phrase_methods(T)
rows = []
for i, p in enumerate(test):
    row = [p]
    for k in ("raw", "contrast", "hub-z", "centred"):
        v = pm_test[k][i]
        pct = 100.0 * (pm_bank[k] < v).mean()
        row.append(f"{v:+.3f} (pct {pct:.0f})")
    rows.append(row)
print(table(rows, ["phrase", "raw (percentile in bank)", "contrast", "hub-z", "centred"]))
print(f"\nraw closeness in the phrase bank: mean {pm_bank['raw'].mean():.3f} std {pm_bank['raw'].std():.3f}; test phrases range "
      f"{pm_test['raw'].min():.3f}..{pm_test['raw'].max():.3f}")
print("top 15 bank phrases (raw):", "; ".join(phrases[j] for j in np.argsort(-pm_bank["raw"])[:15]))
print("top 15 bank phrases (contrast):", "; ".join(phrases[j] for j in np.argsort(-pm_bank["contrast"])[:15]))
print("top 15 bank phrases (hub-z):", "; ".join(phrases[j] for j in np.argsort(-pm_bank["hub-z"])[:15]))
