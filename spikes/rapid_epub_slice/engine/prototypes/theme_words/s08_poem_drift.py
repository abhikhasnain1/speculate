"""Step 8: the poem drift meter. Two poems from the library's texts; swap k words (same part of speech) for
 (A) random library words  = the noise level,
 (B) words drawn from the theme's top steered candidates (what a theme-steered swap list would offer),
 (C) the least on-theme words (steering the other way).
Measure the change in closeness to the theme (poem embedded as a document, theme as a query, like the app's search) and express it
(i) in raw cosine, (ii) in noise standard deviations (z against random swaps of the same size), (iii) as a share of the way to
the library's 99th-percentile passage ('moved N % toward the theme').
Grammar is ignored here (no inflection), which is a limitation of this test, not of the idea."""
import os, sys, re, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import spacy
from common import Embedder, Library, QRY, DOC, table
from theme import *
from scipy.stats import spearmanr

POEMS = sys.argv[1].split(";") if len(sys.argv) > 1 else ["Ode to the West Wind", "I Wandered Lonely As a Cloud"]
from s03b_pool import POOL, CYBER
THEMES = {"science fiction": POOL[:12], "cyberpunk": CYBER}
TRIALS, KS = 100, (1, 3, 5, 10)
E = Embedder(batch=64); L = Library()
nlp = spacy.load("en_core_web_sm", disable=["ner", "parser"])
V, M, idx = load_vocab("doc")
filt = (V["total"][idx] >= 5) & ~V["is_name"][idx]
bank = E.embed(GENERIC_BANK, QRY); contrast = anchor_vec(E, CONTRAST, QRY)
S = Scorer(M[filt], bank, contrast)
surf = np.array([V["surface"][i] for i in idx])
kept = np.flatnonzero(filt)
# part of speech of each kept word from the spaCy pass
posn = np.array([V["pos"][i] for i in idx])
rng = np.random.default_rng(11)

for tname, phrases in THEMES.items():
    theme = anchor_vec(E, phrases, QRY)
    pscore = L.matrix @ theme
    hi99, med = np.percentile(pscore, 99), np.median(pscore)
    cal = S.hub_contrast(M, theme)
    cal_by_word = {V['surface'][i]: c for i, c in zip(idx, cal)}
    print(f"\n================ theme: {tname} ================")
    print(f"library passages: median {med:.3f}, std {pscore.std():.3f}, 95th {np.percentile(pscore,95):.3f}, 99th {hi99:.3f}, max {pscore.max():.3f}")
    pools = {}
    for pos in ("NOUN", "VERB", "ADJ"):
        ok = kept[posn[kept] == pos]
        by = ok[np.argsort(-cal[ok])]
        pools[pos] = {"random": ok, "steered": by[:200], "anti": by[-200:]}
    print("steered NOUN candidates (top 12):", ", ".join(surf[j] for j in pools["NOUN"]["steered"][:12]),
          "| VERB:", ", ".join(surf[j] for j in pools["VERB"]["steered"][:8]), "| ADJ:", ", ".join(surf[j] for j in pools["ADJ"]["steered"][:8]))
    for pt in POEMS:
        poem = [p for p in L.poems if p[1].lower().startswith(pt.lower())][0]
        text = poem[2]
        doc = nlp(text)
        slots = [(t.idx, t.idx + len(t.text), t.pos_) for t in doc if t.pos_ in ("NOUN", "VERB", "ADJ") and t.is_alpha and len(t.text) > 2]
        base = float(E.embed([text], DOC)[0] @ theme)
        print(f"\n--- '{poem[1]}' ({len(text.split())} words, {len(slots)} swappable words); closeness to theme {base:.3f}; "
              f"gap to the 99th-percentile passage {hi99-base:+.3f} ---")
        def apply(chosen):          # chosen: list of (slot index, replacement word)
            out, last = [], 0
            for si, w in sorted(chosen, key=lambda c: slots[c[0]][0]):
                a, b, _ = slots[si]; out += [text[last:a], w]; last = b
            return "".join(out) + text[last:]
        rows = []; extra = []
        for k in KS:
            res = {}; wl = {}
            for mode in ("random", "steered", "anti"):
                versions, wdelta = [], []
                for _ in range(TRIALS):
                    si = rng.choice(len(slots), k, replace=False)
                    picks = [(s, rng.choice(pools[slots[s][2]][mode])) for s in si]
                    versions.append(apply([(s, surf[j]) for s, j in picks]))
                    # word-level change: calibrated score of each new word minus the old word's (0 if the old word is not in the vocabulary)
                    d = 0.0
                    for s, j in picks:
                        old = text[slots[s][0]:slots[s][1]].lower()
                        d += cal[j] - cal_by_word.get(old, 0.0)
                    wdelta.append(d)
                v = E.embed(versions, DOC) @ theme - base
                res[mode] = v; wl[mode] = np.array(wdelta)
            allv = np.concatenate([res[m] for m in res]); allw = np.concatenate([wl[m] for m in wl])
            extra.append(f"k={k}: Spearman(poem-level change, sum of word-level score changes) over {len(allv)} versions = {spearmanr(allv, allw).correlation:.2f}")
            sd, mu = res["random"].std(), res["random"].mean()
            share = lambda d: 100.0 * d / (hi99 - base)
            rows.append([k, f"{mu:+.4f} +- {sd:.4f}", f"{res['steered'].mean():+.4f} +- {res['steered'].std():.4f}", f"{res['anti'].mean():+.4f} +- {res['anti'].std():.4f}",
                         f"{(res['steered'].mean() - mu) / max(sd, 1e-9):.1f}", f"{share(res['steered'].mean()):.1f} % (noise +-{abs(share(sd)):.1f})",
                         f"{(res['steered'] > res['random'].max()).mean()*100:.0f} %"])
        print(table(rows, ["swaps", "random swaps: change in closeness", "steered swaps", "anti-steered swaps", "steered vs random (noise SDs)",
                           "steered: share of gap to 99th-pct passage", "steered runs above the best random run"]))
        print("word-level versus poem-level change:", "; ".join(extra))
        # which swaps did the most: one 5-swap steered version, each swap applied alone
        si = rng.choice(len(slots), 5, replace=False)
        chosen = [(s, surf[pools[slots[s][2]]["steered"][rng.integers(0, 40)]]) for s in si]
        full = float(E.embed([apply(chosen)], DOC)[0] @ theme) - base
        alone = E.embed([apply([c]) for c in chosen], DOC) @ theme - base
        wo = E.embed([apply([c for c in chosen if c is not x]) for x in chosen], DOC) @ theme - base
        names = [f"{text[slots[s][0]:slots[s][1]]} -> {w}" for s, w in chosen]
        print(f"one 5-swap steered version: total {full:+.4f} ({100*full/(hi99-base):.1f} % toward the 99th-pct passage); per swap alone / drop if left out:")
        print(table([[n, f"{a:+.4f}", f"{full-w:+.4f}"] for n, a, w in zip(names, alone, wo)], ["swap", "alone", "contribution (full minus without it)"]))
        print(f"sum of single-swap effects {alone.sum():+.4f} vs all together {full:+.4f}")
