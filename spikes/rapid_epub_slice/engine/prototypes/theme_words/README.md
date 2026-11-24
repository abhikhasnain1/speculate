# Theme-words prototype (package 3P)

Throw-away scripts that answer "how should theme words, saved labels and theme-steered swaps work?". They are **not wired into the app** and the
app code is untouched. Its findings shaped the theme words, labels and steering in the app.

## What they read and write

- **Library (read-only):** the private sample copy at `Speculate-builds\sample-3p\data-speculate-v2` ("All eras" database: 89,925 passages, 83 books,
  plus 117 poems as texts). Override with the environment variable `SPECULATE_3P_DATA`. `common.py` refuses to open a path that does not contain
  `sample-3p`.
- **Embeddings:** Ollama's HTTP API (`/api/embed`, model `nomic-embed-text`, same `search_document: ` / `search_query: ` prefixes as the engine). Ollama must be
  running on `127.0.0.1:11434`. Every embedding is cached in `Speculate-builds\tmp\3p-cache\embed_cache.sqlite` (override: `SPECULATE_3P_CACHE`), so reruns
  are cheap. The caches (vectors, pickles) live outside the repository and are never committed.
- **Engine code reused:** `wisp_slice.v2.regions.Corpus` (the tokenizer and name flags the region labels use) and `wisp_slice.v2.keywords.keyness`
  (the Distinctive words maths).

## How to run

Use only the build venv Python, in isolated mode, with UTF-8, from any directory (the scripts add their own folder to the path):

```powershell
$py = "F:\Files and Projects\Godot Projects\Speculate-builds\venv-build\Scripts\python.exe"
$d  = "F:\...\spikes\rapid_epub_slice\engine\prototypes\theme_words"
& $py -I -X utf8 "$d\s01a_spacy_pass.py"       # once: spaCy lemma / part of speech pass (about 80 s)
& $py -I -X utf8 "$d\s01b_vocab.py"            # once: the vocabulary (engine Corpus + spaCy join)
& $py -I -X utf8 "$d\s01c_embed_vocab.py"      # once: embeds the vocabulary four ways (about 8 min in all; the first variant, 48k words, takes 3.5 min)
```

Then any of them, in any order (each prints Markdown tables):

| script | question |
|---|---|
| `s01e_filters.py` | vocabulary counts, filters, name flags, lemmas, cost numbers |
| `s02a_variants.py`, `s02e_variants_calibrated.py` | bare word vs prefix vs template; anchor prefix |
| `s02b_calibration.py` | raw vs calibrated rankings; the globule/drop and plasma-sword phrase cases |
| `s02c_pairs.py`, `s02f_creator_cases.py` | 30 hand-made phrase pairs; my own test cases with the recommended set-up |
| `s02d_contextual.py` | the third route: score a word by the passages it appears in |
| `s03_stability.py`, `s03b_anchor_count.py`, `s03c_routes_stability.py` | stability across wordings; how many anchors; stability of the three routes |
| `s04_keyness.py` | keyness of top passages vs vocabulary closeness |
| `s05_book_words.py [theme] ["Book A;Book B"]` | most on-theme words in a book, with passage ids and snippets |
| `s06_leave_one_out.py` | words that make a passage read as the theme; cost per passage |
| `s07_same_word.py [words]` | the same word in different books |
| `s08_poem_drift.py` | poem drift meter and steered swaps vs random swaps |
| `s09_phrases.py [book]` | spaCy noun chunks vs single words |
| `s10_labels.py` | saved labels learned from examples / book tags, tested on held-out books |

`theme.py` holds the scorers, anchors, generic bank and the hand-picked sanity lists; `s03b_pool.py` the 24-phrase anchor pool and the cyberpunk phrases.
Seed word lists, phrase pairs and example passages are the prototype author's own judgement (the example passages are invented, not from any book).
Passage ids in the tables are the last six characters of the engine's chunk ids.
