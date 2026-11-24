"""Step 2d: a third route, 'contextual closeness': score a word by how on-theme the PASSAGES it appears in are (no word embedding at all).
 score(w) = shrunk mean of passage closeness over the passages containing w, minus the same for the passages' own books ('lift', removes the book effect)
Compared with route 1 (bare-word vectors) on: seed AUC, stability across the four wordings, overlap with keyness, and the words it ranks first.
The passage score is cosine(passage vector, theme query vector) minus cosine with the contrast query, like a search with a 'not that'."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from common import Embedder, Library, QRY, DOC, table, rbo, jaccard
from theme import *

E = Embedder(); L = Library()
V, M, idx = load_vocab("doc")
B = V["binary"].tocsr().astype(np.float32)            # passages x terms (counts per passage binarised)
n_w = np.asarray(B.sum(axis=0)).ravel()
ok = (V["total"] >= 2) & ~V["is_name"] & (n_w >= 3)
surf = np.array(V["surface"])
pos_of = {s: j for j, s in enumerate(surf)}
sci = np.array([pos_of[w] for w in SCI_SEED if w in pos_of and ok[pos_of[w]]]); plain = np.array([pos_of[w] for w in PLAIN_SEED if w in pos_of and ok[pos_of[w]]])
contrast = anchor_vec(E, CONTRAST, QRY)
src = np.array([L.source_order.index(s) for s in L.source_ids])
K = 5.0
def route3(theme, lift=True):
    c = L.matrix @ theme - L.matrix @ contrast                      # passage on-theme score
    if lift:                                                         # subtract the book's mean so the book's own flavour is set aside
        bm = np.bincount(src, weights=c) / np.bincount(src); c = c - bm[src]
    mean = c.mean()
    s = (B.T @ c + K * mean) / (n_w + K)                             # shrink small counts toward the overall mean
    return np.where(ok, s, -9.0)
W = list(THEME_WORDINGS.values())
themes = {w: anchor_vec(E, [w], QRY) for w in W}
ens = anchor_vec(E, W, QRY)
print(f"words with >= 3 passages, used >= 2 times, not a name: {ok.sum()}  (seed sci {len(sci)}, plain {len(plain)})")
for lift in (False, True):
    sc = {w: route3(t, lift) for w, t in themes.items()}
    top = {w: list(np.argsort(-sc[w])[:50]) for w in W}
    pairs = [(a, b) for i, a in enumerate(W) for b in W[i + 1:]]
    se = route3(ens, lift)
    print(f"\n=== contextual route, book effect {'removed (lift)' if lift else 'kept'} ===")
    print(f"AUC sci vs plain: single wordings {np.mean([auc(sc[w], sci, plain) for w in W]):.3f}, ensemble {auc(se, sci, plain):.3f}")
    print(f"stability of the four wordings: mean pairwise Jaccard top-50 {np.mean([jaccard(top[a], top[b]) for a, b in pairs]):.2f}, "
          f"RBO {np.mean([rbo(top[a], top[b]) for a, b in pairs]):.2f}; in all four top 50: {len(set.intersection(*[set(top[w]) for w in W]))}")
    print("ensemble top 40:", ", ".join(surf[np.argsort(-se)[:40]]))
    if lift:
        print("ensemble top 40 with >=20 passages:", ", ".join([surf[j] for j in np.argsort(-se) if n_w[j] >= 20][:40]))
# one-off words: what does this route say about a word used once or twice?
Bc = V["counts"].tocsr()
once = (V["total"] <= 2) & ~V["is_name"] & (n_w >= 1)
c = L.matrix @ ens - L.matrix @ contrast
bm = np.bincount(src, weights=c) / np.bincount(src); cl = c - bm[src]
s1 = np.where(once, (B.T @ cl) / np.maximum(n_w, 1), -9)
print("\nwords used once or twice in the whole library, best contextual score (book effect removed):", ", ".join(surf[np.argsort(-s1)[:40]]))
# agreement with the bare-word route and with keyness
filt = (V["total"][idx] >= 2) & ~V["is_name"][idx]
bank = E.embed(GENERIC_BANK, QRY); S = Scorer(M[filt], bank, contrast)
r1 = np.full(len(surf), -9.0); r1[idx] = S.contrast_diff(M, ens)
a = set(np.argsort(-r1)[:100]); b = set(np.argsort(-route3(ens, True))[:100]); b2 = set(np.argsort(-route3(ens, False))[:100])
print(f"\ntop-100 Jaccard: bare-word route (contrast) vs contextual (lift) {jaccard(a, b):.2f}; vs contextual (no lift) {jaccard(a, b2):.2f}")
