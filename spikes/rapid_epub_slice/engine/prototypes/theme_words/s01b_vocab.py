"""Step 1b: the library's vocabulary, built with the engine's own Corpus (so the words are the ones the app counts:
lower-case, stop words dropped, plurals folded, names flagged), joined with spaCy lemma / part of speech.
Writes CACHE/vocab.pkl and prints the numbers the report quotes."""
import os, pickle, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from collections import Counter, defaultdict
import numpy as np
from scipy import sparse
from common import Library, CACHE
from wisp_slice.v2 import regions as R

L = Library()
t0 = time.perf_counter()
corpus = R.Corpus(L.texts)
t_corpus = time.perf_counter() - t0
terms, surface, proper = corpus.terms, corpus.surface, corpus.proper[:len(corpus.terms)]
counts = corpus.counts.tocsr()                  # passages x terms
src_index = {s: i for i, s in enumerate(L.source_order)}
member = sparse.csr_matrix((np.ones(len(L.texts), dtype=np.float32), ([src_index[s] for s in L.source_ids], np.arange(len(L.texts)))),
                           shape=(len(L.source_order), len(L.texts)))
per_book = (member @ counts).tocsr()            # books x terms (counts)
per_book_docs = (member @ corpus.binary).tocsr()
total = np.asarray(counts.sum(axis=0)).ravel()
docfreq = np.asarray(corpus.binary.sum(axis=0)).ravel()
books_with = np.asarray((per_book > 0).sum(axis=0)).ravel()

sp = pickle.load(open(CACHE / "spacy_pass.pkl", "rb"))
by_surface = defaultdict(Counter)
for (s, lem, pos), n in sp["total"].items():
    by_surface[s][(lem, pos)] += n
lemma, pos, propn_share = [], [], []
for t, s in zip(terms, surface):
    c = by_surface.get(s) or by_surface.get(t)
    if not c:
        lemma.append(t); pos.append("?"); propn_share.append(0.0); continue
    (lem, ps), _ = c.most_common(1)[0]
    lemma.append(lem); pos.append(ps)
    tot = sum(c.values()); propn_share.append(sum(n for (l, p), n in c.items() if p == "PROPN") / tot)
lemma, pos, propn_share = np.array(lemma), np.array(pos), np.array(propn_share)
is_name = proper | (propn_share >= 0.5)

print(f"passages {len(L.texts)}  books {len(L.source_order)}  tokens(content) {int(total.sum())}  corpus build {t_corpus:.0f}s")
print(f"types (folded terms) {len(terms)}  hapax {(total==1).sum()}  count>=2 {(total>=2).sum()}  >=3 {(total>=3).sum()}  >=5 {(total>=5).sum()}  >=10 {(total>=10).sum()}")
print(f"engine-flagged names {proper.sum()}  spaCy PROPN>=50% {(propn_share>=0.5).sum()}  either {is_name.sum()}")
print(f"distinct lemmas among all types {len(set(lemma))}  among count>=2 non-names {len(set(lemma[(total>=2)&~is_name]))}")
keep = (total >= 2) & ~is_name
print(f"kept (count>=2, not a name): types {keep.sum()}  distinct lemmas {len(set(lemma[keep]))}")
print("pos mix of kept:", Counter(pos[keep]).most_common(8))
pickle.dump({"terms": terms, "surface": surface, "proper": proper, "is_name": is_name, "total": total, "docfreq": docfreq,
             "books_with": books_with, "lemma": lemma, "pos": pos, "propn_share": propn_share,
             "per_book": per_book, "source_order": L.source_order, "counts": counts, "binary": corpus.binary},
            open(CACHE / "vocab.pkl", "wb"))
