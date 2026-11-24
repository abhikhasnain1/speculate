"""Step 6: leave-one-out. Remove each word of a passage in turn, re-embed (as a document, like the engine), and measure the drop in
closeness to the theme. Positive = the word was pulling the passage toward the theme.
Part 1: five passages in detail (top-scoring passages from five different books, 40-110 words).
Part 2: 40 more passages: does the cheap word-level score (step 2, calibrated) predict the expensive leave-one-out drop?
Also times the cost per passage and measures the noise floor (the drop when a plain function word such as 'the' is removed)."""
import os, sys, re, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from scipy.stats import spearmanr
from common import Embedder, Library, QRY, DOC, table
from theme import *
from wisp_slice.v2 import vocab as vocab_mod

E = Embedder(batch=64); L = Library()
V, M, idx = load_vocab("doc")
filt = (V["total"][idx] >= 2) & ~V["is_name"][idx]
bank = E.embed(GENERIC_BANK, QRY); contrast = anchor_vec(E, CONTRAST, QRY)
S = Scorer(M[filt], bank, contrast)
from s03b_pool import POOL
theme = anchor_vec(E, POOL[:12], QRY)
cal_w = dict(zip((V["surface"][i] for i in idx), S.hub_contrast(M, theme)))
term_of_surface = {V["surface"][i]: i for i in range(len(V["surface"]))}
pscore = L.matrix @ theme
print(f"library passage closeness: std {pscore.std():.3f}; 99th percentile {np.percentile(pscore, 99):.3f}")
WORD = re.compile(r"[^\W\d_]+(?:['’][^\W\d_]+)?")

def loo(text: str):
    """(base cosine, [(word, start, end, drop)]) for every word token; function words are included to measure the noise floor."""
    spans = [(m.group().lower(), m.start(), m.end()) for m in WORD.finditer(text)]
    variants = []
    for w, a, b in spans:
        s = text[:a].rstrip(" ") + (" " if a > 0 and b < len(text) else "") + text[b:].lstrip(" ")
        variants.append(s)
    vecs = E.embed([text] + variants, DOC)
    c = vecs @ theme
    return float(c[0]), [(w, a, b, float(c[0] - c[i + 1])) for i, (w, a, b) in enumerate(spans)]

# ---- part 1: five passages --------------------------------------------------------------------------
order = np.argsort(-pscore)
META = re.compile(r"science.fiction|sci-?fi|copyright|etext|gutenberg|magazine|anthology|stories|published|publisher|royalt|edition", re.I)
ok_text = lambda i: not META.search(L.texts[i])         # skip blurbs and front matter that name the theme or the publisher
picked, seen_books = [], set()
for i in order[:5000]:
    n = len(L.texts[i].split())
    if 40 <= n <= 110 and L.source_ids[i] not in seen_books and ok_text(i):
        picked.append(i); seen_books.add(L.source_ids[i])
    if len(picked) == 5: break
times = []
for i in picked:
    t0 = time.perf_counter()
    base, d = loo(L.texts[i])
    dt = time.perf_counter() - t0; times.append((dt, len(d)))
    content = [(w, dr) for w, a, b, dr in d if w not in vocab_mod.STOP_WORDS and len(w) >= 3]
    func = np.array([dr for w, a, b, dr in d if w in vocab_mod.STOP_WORDS or len(w) < 3])
    agg = {}
    for w, dr in content: agg[w] = agg.get(w, 0.0) + dr
    ranked = sorted(agg.items(), key=lambda kv: -kv[1])
    print(f"\n--- passage {L.chunk_ids[i][-6:]} from {L.title_of_row(i)} ({len(d)} words); closeness {base:.3f} (library median {np.median(pscore):.3f}) ---")
    print(" ".join(L.texts[i].split())[:260] + ("..." if len(L.texts[i]) > 260 else ""))
    print("drop when removed (top 6):", ", ".join(f"{w} {dr:+.4f}" for w, dr in ranked[:6]))
    print("  lowest 3 (removing them RAISES closeness):", ", ".join(f"{w} {dr:+.4f}" for w, dr in ranked[-3:]))
    print(f"  noise floor from {len(func)} function words: mean {func.mean():+.4f}, std {func.std():.4f}, |max| {np.abs(func).max():.4f}; "
          f"content words above 2 std of that: {sum(1 for w, dr in ranked if dr > func.mean() + 2 * func.std())} of {len(ranked)}")
    print(f"  cost: {dt:.2f}s for {len(d)} re-embeddings")
print("\ncost per passage (seconds, words):", [(round(t, 2), n) for t, n in times])

# ---- part 2: does the word-level score predict leave-one-out? ----------------------------------------------
rng = np.random.default_rng(3)
pool = [i for i in order[:3000] if 30 <= len(L.texts[i].split()) <= 120 and ok_text(i)]
pool2 = [i for i in rng.choice(len(L.texts), 3000, replace=False) if 30 <= len(L.texts[i].split()) <= 120 and ok_text(i)]
for name, cand in (("top-3000 theme passages", pool), ("random passages", pool2)):
    sel = list(rng.choice(cand, 20, replace=False))
    rhos, pooled_x, pooled_y = [], [], []
    t0 = time.perf_counter()
    for i in sel:
        base, d = loo(L.texts[i])
        agg = {}
        for w, a, b, dr in d:
            if w in cal_w: agg[w] = agg.get(w, 0.0) + dr
        if len(agg) >= 6:
            xs = [cal_w[w] for w in agg]; ys = list(agg.values())
            rhos.append(spearmanr(xs, ys).correlation); pooled_x += xs; pooled_y += ys
    print(f"\n{name}: 20 passages in {time.perf_counter()-t0:.1f}s; per-passage Spearman(word score, leave-one-out drop): "
          f"mean {np.nanmean(rhos):.2f}, median {np.nanmedian(rhos):.2f}, range {np.nanmin(rhos):.2f}..{np.nanmax(rhos):.2f}")
    print(f"   pooled over {len(pooled_x)} words: Spearman {spearmanr(pooled_x, pooled_y).correlation:.2f}")
