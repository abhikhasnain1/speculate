"""Step 1a: one spaCy pass (tagger + lemmatizer only) over every passage.
Writes CACHE/spacy_pass.pkl: {(surface_lower, lemma, pos): count} overall and per source, so lemma and proper-noun
flags can be joined to the engine's own vocabulary. Takes a few minutes on ~90k passages."""
import os, pickle, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from collections import Counter, defaultdict
from common import Library, CACHE

def main() -> None:
    import spacy
    L = Library()
    nlp = spacy.load("en_core_web_sm", disable=["parser", "ner"])
    nlp.max_length = 2_000_000
    total = Counter(); per_src = defaultdict(Counter)
    t0 = time.perf_counter()
    n_tok = 0
    for i, doc in enumerate(nlp.pipe(L.texts, batch_size=256, n_process=3)):
        sid = L.source_ids[i]
        for t in doc:
            if not t.is_alpha or len(t.text) < 3:
                continue
            k = (t.text.lower(), t.lemma_.lower(), t.pos_)
            total[k] += 1; per_src[sid][k] += 1; n_tok += 1
        if i % 10000 == 0:
            print(i, f"{time.perf_counter()-t0:.0f}s", flush=True)
    secs = time.perf_counter() - t0
    with open(CACHE / "spacy_pass.pkl", "wb") as f:
        pickle.dump({"total": total, "per_src": dict(per_src), "seconds": secs, "tokens": n_tok}, f)
    print("done", n_tok, "tokens", f"{secs:.0f}s")

if __name__ == "__main__":
    main()
