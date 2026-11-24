"""Step 5: the most on-theme words in one book, each traceable to its passages.
Three rankings of the book's own words (every non-name word, even if used once):
  word-level : calibrated closeness of the bare word to the theme (step 2: hub-z + contrast)  -> a property of the word, the same in every book
  contextual : mean on-theme score of the passages of THIS book that contain the word (theme minus contrast, shrunk toward the book's mean)
  combined   : the two as z-scores (within the book) added
plus the engine's keyness inside the book (top 10 % theme passages versus the rest of the book), for texture.
usage: python s05_book_words.py [theme] ["Book A;Book B"]"""
import os, sys, re
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from common import Embedder, Library, QRY, DOC, table
from theme import *
from s03b_pool import POOL
from wisp_slice.v2.keywords import keyness

theme_name = sys.argv[1] if len(sys.argv) > 1 else "science fiction"
BOOKS = sys.argv[2].split(";") if len(sys.argv) > 2 else ["The Time Machine", "The First Men in the Moon", "Herland", "Dr. Heidenhoff", "Frankenstein"]
E = Embedder(); L = Library()
V, M, idx = load_vocab("doc")
filt = (V["total"][idx] >= 2) & ~V["is_name"][idx]
bank = E.embed(GENERIC_BANK, QRY); contrast = anchor_vec(E, CONTRAST, QRY)
S = Scorer(M[filt], bank, contrast)
if theme_name == "science fiction":
    wordings = POOL[:12]
elif theme_name == "cyberpunk":
    from s03b_pool import CYBER
    wordings = CYBER
else:
    wordings = [theme_name]
theme = anchor_vec(E, wordings, QRY)
nt = len(V["terms"])
word_cal = np.full(nt, np.nan); word_cal[idx] = S.hub_contrast(M, theme)
pscore = L.matrix @ theme
pctx = pscore - L.matrix @ contrast
ref = np.sort(word_cal[idx][filt]); pct = lambda v: 100.0 * np.searchsorted(ref, v) / len(ref)
surf = V["surface"]
B = V["binary"].tocsr().astype(np.float32); Bc = B.tocsc()
counts_csc = V["counts"].tocsc()
print(f"theme: {theme_name} ({len(wordings)} anchor phrases); library passage closeness: median {np.median(pscore):.3f}, 95th pct {np.percentile(pscore,95):.3f}, 99th {np.percentile(pscore,99):.3f}")

def snippet(text, word, width=55):
    m = re.search(r"\b" + re.escape(word[:max(3, len(word) - 1)]) + r"\w*", text, re.I)
    if not m: return " ".join(text[:2 * width].split())
    a = max(0, m.start() - width); b = min(len(text), m.end() + width)
    return ("..." if a else "") + " ".join(text[a:b].split()) + ("..." if b < len(text) else "")

def z(x): return (x - np.nanmean(x)) / (np.nanstd(x) + 1e-9)
summary = []
for b in BOOKS:
    rows = L.rows_of_title(b); title = L.title_of_row(rows[0])
    sub = counts_csc[rows, :]; c_book = np.asarray(sub.sum(axis=0)).ravel()
    bsub = Bc[rows, :]
    present = np.flatnonzero((c_book >= 1) & ~V["is_name"] & ~np.isnan(word_cal))
    n_in = np.asarray(bsub[:, present].sum(axis=0)).ravel()
    bm = pctx[rows].mean()
    ctx = (bsub[:, present].T @ pctx[rows] + 3.0 * bm) / (n_in + 3.0)           # shrunk mean passage score
    wz, cz = z(word_cal[present]), z(ctx)
    comb = wz + cz
    o_w, o_c, o_b = np.argsort(-wz), np.argsort(-cz), np.argsort(-comb)
    print(f"\n##### {title}: {len(rows)} passages, {len(present)} distinct non-name words; mean passage closeness {pscore[rows].mean():.3f}")
    print("word-level top 20 :", ", ".join(surf[present[j]] for j in o_w[:20]))
    print("contextual top 20 :", ", ".join(surf[present[j]] for j in o_c[:20]))
    trows = []
    for j in o_b[:20]:
        t = present[j]
        prow = rows[np.asarray(bsub[:, t].todense()).ravel() > 0]
        k = prow[np.argmax(pctx[prow])]
        trows.append([surf[t], int(c_book[t]), len(prow), f"{word_cal[t]:+.1f} (p{pct(word_cal[t]):.0f})", f"{ctx[j]:+.3f}", L.chunk_ids[k][-6:], snippet(L.texts[k], surf[t])])
    print(table(trows, ["word", "uses", "passages", "word score (pct in library)", "passage context", "passage", "snippet (most on-theme passage)"]))
    n = max(5, len(rows) // 10); sel = rows[np.argsort(-pscore[rows])[:n]]
    selv = np.zeros(len(L.texts), np.float32); selv[sel] = 1
    selected = np.asarray(V["counts"].T @ selv, dtype=np.float64).ravel()
    zz, over = keyness(selected, c_book.astype(np.float64))
    keep = np.flatnonzero(over & (selected >= 2) & (zz > 0) & ~V["is_name"])
    print(f"keyness in the book (top {n} passages vs rest of the book): " + ", ".join(surf[j] for j in keep[np.lexsort((keep, -zz[keep]))][:20]))
    summary.append([title, len(rows), f"{pscore[rows].mean():.3f}", f"{np.mean(sorted(word_cal[present])[-25:]):+.1f}"])
print("\n" + table(summary, ["book", "passages", "mean passage closeness to theme", "mean word score of its 25 best words"]))
allb = []
for s in L.source_order:
    r = np.flatnonzero(np.array(L.source_ids) == s); allb.append((pscore[r].mean(), L.titles[s], len(r)))
allb.sort(reverse=True)
print("\nbooks by mean passage closeness to the theme: top 8:", "; ".join(f"{t} {m:.3f}" for m, t, n in allb[:8]))
print("bottom 8:", "; ".join(f"{t} {m:.3f}" for m, t, n in allb[-8:]))
