"""Step 7: the same word in different books. Uses the stored passage vectors (no new embedding): for a word, the closeness to the
theme of the passages that contain it, minus the closeness of the same book's other passages (the book's own baseline).
So 'lift' says whether the word is used in a more on-theme way in that book than the book's usual."""
import os, sys, re
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from common import Embedder, Library, QRY, table
from theme import *

WORDS = sys.argv[1].split(",") if len(sys.argv) > 1 else ["field", "light", "power", "engine", "glass", "ray", "cell", "metal", "signal", "world"]
E = Embedder(); L = Library()
V, M, idx = load_vocab("doc")
from s03b_pool import POOL
theme = anchor_vec(E, POOL[:12], QRY)
pscore = L.matrix @ theme
counts = V["counts"].tocsc()
surf = list(V["surface"]); term = {w: i for i, w in enumerate(surf)}
src = np.array(L.source_ids)
def snippet(text, word, width=55):
    m = re.search(r"\b" + re.escape(word) + r"\w*", text, re.I)
    if not m: return text[:2 * width]
    a = max(0, m.start() - width); b = min(len(text), m.end() + width)
    return ("..." if a else "") + " ".join(text[a:b].split()) + ("..." if b < len(text) else "")
sd = pscore.std()
for w in WORDS:
    if w not in term: print(w, "not in vocabulary"); continue
    j = term[w]
    rows = counts[:, j].nonzero()[0]
    out = []
    for s in L.source_order:
        r = rows[src[rows] == s]
        if len(r) < 5: continue
        allb = np.flatnonzero(src == s)
        rest = np.setdiff1d(allb, r)
        lift = pscore[r].mean() - pscore[rest].mean()
        k = r[np.argmax(pscore[r])]
        out.append((lift, L.titles[s], len(r), pscore[r].mean(), k))
    out.sort(reverse=True)
    lifts = np.array([o[0] for o in out])
    print(f"\n### {w}: in {len(rows)} passages, {len(out)} books with >=5 passages; lift range {lifts.min():+.3f}..{lifts.max():+.3f} "
          f"(library std of passage closeness {sd:.3f}); between-book std of lift {lifts.std():.3f}")
    show = out[:3] + out[-3:]
    print(table([[t[:34], n, f"{m:.3f}", f"{lf:+.3f}", L.chunk_ids[k][-6:], snippet(L.texts[k], w)] for lf, t, n, m, k in show],
                ["book", "passages", "mean closeness", "lift vs own book", "passage", "snippet (its most on-theme passage)"]))
