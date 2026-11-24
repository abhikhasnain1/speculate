"""Step 9: noun chunks (spaCy) for one book: do phrases add value over single words?
Chunks: 2-4 words after dropping leading determiners/pronouns, lower-cased. Scored like words (calibrated, step 2) with phrases embedded as documents.
Reports the top phrases next to the top words, how many top phrases contain a top word (redundant), and the phrases whose score is well above every
word inside them (the 'plasma sword' case: the phrase says more than its parts)."""
import os, sys, re, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from collections import Counter
from common import Embedder, Library, QRY, DOC, table
from theme import *
from wisp_slice.v2 import vocab as vocab_mod

BOOK = sys.argv[1] if len(sys.argv) > 1 else "The First Men in the Moon"
import spacy
E = Embedder(); L = Library()
V, M, idx = load_vocab("doc")
filt = (V["total"][idx] >= 2) & ~V["is_name"][idx]
bank = E.embed(GENERIC_BANK, QRY); contrast = anchor_vec(E, CONTRAST, QRY)
S = Scorer(M[filt], bank, contrast)
from s03b_pool import POOL
theme = anchor_vec(E, POOL[:12], QRY)
fold_score = {V["terms"][i]: sc for i, sc in zip(idx, S.hub_contrast(M, theme))}      # keyed by the engine's folded term (plurals folded)
class _Scores:
    """word -> calibrated score, looking the word up the way the engine counts it (plurals folded)."""
    def __contains__(self, w): return vocab_mod.fold(w) in fold_score
    def __getitem__(self, w): return fold_score[vocab_mod.fold(w)]
    def get(self, w, d=None): return fold_score.get(vocab_mod.fold(w), d)
word_score = _Scores()
rows = L.rows_of_title(BOOK)
t0 = time.perf_counter()
nlp = spacy.load("en_core_web_sm", disable=["ner"])
chunks = Counter(); where = {}
for r, doc in zip(rows, nlp.pipe([L.texts[i] for i in rows], batch_size=100)):
    for nc in doc.noun_chunks:
        toks = [t for t in nc if not t.is_space and not t.is_punct]
        while toks and (toks[0].pos_ in ("DET", "PRON", "NUM", "ADP", "CCONJ") or toks[0].is_stop and toks[0].pos_ != "NOUN"): toks = toks[1:]
        if len(toks) < 2 or len(toks) > 4 or any(t.pos_ == "PROPN" for t in toks) or not all(t.is_alpha for t in toks): continue
        key = " ".join(t.text.lower() for t in toks)
        chunks[key] += 1; where.setdefault(key, r)
t_spacy = time.perf_counter() - t0
phr = list(chunks)
t0 = time.perf_counter(); P = E.embed(phr, DOC); t_emb = time.perf_counter() - t0
ps = S.hub_contrast(P, theme)
print(f"{BOOK}: {len(rows)} passages; {len(phr)} distinct noun chunks (2-4 words, no names); spaCy {t_spacy:.0f}s, embedding {t_emb:.0f}s")
def parts(p): return [w for w in vocab_mod.words(p)]
rowsout = []
topw = set(sorted(fold_score, key=lambda t: -fold_score[t])[:300])
order = np.argsort(-ps)
def emergent(i):
    ws = [word_score[w] for w in parts(phr[i]) if w in word_score]
    return ps[i] - max(ws) if ws else np.nan
for i in order[:30]:
    ws = parts(phr[i])
    rowsout.append([phr[i], chunks[phr[i]], f"{ps[i]:+.2f}", ", ".join(f"{w} {word_score.get(w, float('nan')):+.1f}" for w in ws), L.chunk_ids[where[phr[i]]][-6:]])
print(table(rowsout, ["phrase", "uses", "calibrated", "its words (calibrated)", "passage"]))
top50 = order[:50]
print(f"\ntop-50 phrases that contain a library top-300 word: {sum(any(vocab_mod.fold(w) in topw for w in parts(phr[i])) for i in top50)}/50")
em = np.array([emergent(i) for i in range(len(phr))])
good = [i for i in np.argsort(-np.nan_to_num(em, nan=-9)) if ps[i] > np.percentile(ps, 90)][:20]
print("phrases whose score beats every word inside them (and are in the book's top 10 % of phrases):")
print(table([[phr[i], f"{ps[i]:+.2f}", f"{em[i]:+.2f}", ", ".join(f"{w} {word_score.get(w, float('nan')):+.1f}" for w in parts(phr[i]))] for i in good],
            ["phrase", "phrase score", "gain over best word", "words"]))
print(f"\nfraction of phrases where the phrase scores above its best word: {np.nanmean(em > 0):.2f}; median gain {np.nanmedian(em):+.2f}")
# the book's own top single words for comparison
inbook = set()
for r in rows: inbook |= set(vocab_mod.words(L.texts[r]))
tw = sorted(((word_score[w], w) for w in inbook if w in word_score), reverse=True)[:60]
seen_t = set(); tw = [(sc, w) for sc, w in tw if not (vocab_mod.fold(w) in seen_t or seen_t.add(vocab_mod.fold(w)))][:30]
print("\ntop 30 single words in this book:", ", ".join(w for _, w in tw))
