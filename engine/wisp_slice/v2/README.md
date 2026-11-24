# Speculate v2 engine domain layer

Implements `docs/domain-spec.md` (all `/v2` endpoints, including Zines). Mounted by `service.create_app` with `register_v2_routes(app)`; v1 is untouched.

## Module map
| Module | Role |
|---|---|
| `routes.py` | `/v2` router, `V2Route` (error envelope), lazy `SpeculateService` lookup from `app.state.speculate` |
| `service.py` | `SpeculateService`: data root, DB, embedder registry, domain modules |
| `db.py`, `migrations.py` | SQLite (WAL, one writer connection under a lock), single-writer `DataRootLock`, forward-only migrations (schema version 1, triggers enforce immutability/bind-once) |
| `library.py` | sources (in place, sha256, verify/relink), collections, folder import, projects, trash/restore |
| `extract.py` | wraps `SafeSourceReader` + `build_embedding_chunks`; char offsets and page numbers; the outline (chapters, pages, headings) of a source; EPUB, Word, Markdown, TXT and PDF (MOBI is refused with advice to convert to EPUB) |
| `cleanup.py`, `exclusions.py`, `outline.py`, `passages.py` | the shared cleanup step's guesses (with plain-words reasons), what a source leaves out (markers, sections, single passages, anchored to text and saved with the source), the outline of plain text, and the passage preview |
| `docx_text.py`, `markdown_text.py` | Word (python-docx) and Markdown readers for sources and for editable texts |
| `embedding.py` | databases, create/add/embed-changes/rebuild jobs, chunks, vectors (`.npy` batches), map + kNN |
| `embedding_options.py`, `names.py` | build options (3D): `{hide_names, clustering}` stored in `embedding_db.options`; hiding names (spaCy NER, neutral words) for what the embedder reads |
| `jobs.py` | durable cancellable job runner over the `embed_job` table (one worker) |
| `observe.py` | text/arithmetic/axis queries, compare, groups, lexicon (`pos.py`) |
| `labels.py` | saved labels (3B): examples minus counter-examples as a direction in the search vectors, percentile scores, book-tag seeds, archive records; `Labels.direction(label_id)` is the seam for theme words and steering |
| `themes.py` | **Themes (3A)**: a theme is an anchor (typed phrases and/or the library's top passages for a search) minus a contrast; `Direction` (score = `x @ vector`, the seam 3B labels and 3C steering share), `Themes` (saved themes, `resolve`, `word_scores`), the per-database **vocabulary cache** (`<data>/themes/<db_id>/vocab.npz` 16-bit vectors + `vocab.json`, rebuilt as a background `tjob_` job that reuses unchanged words, embedded as `search_document: a word: X`), and the licence / front-matter detector that every word feature uses (`excluded_rows`, built on `cleanup.py`) |
| `theme_words.py`, `schemas_themes.py` | the Theme words routes: the three lists (bare-word closeness, contextual closeness, keyness of the top passages) with steady/wobbly marks, scope to a book with the weak-match reading, a word's passages, the same word in each book, leave-one-out for a passage, words along an A to B axis |
| `compose.py`, `text_ops.py` | editable texts, variants, tagging, cycling, edits, undo, replay of the change log (now also format, revert-all and POS-override changes) |
| `formatting.py` | the shared format layer: block + runs schema, run algebra and remapping (variants and zine text frames) |
| `tags.py`, `search.py`, `recents.py` | tag registry, global search, recents (S2.1, S2.5); permanent delete lives in `library.py` |
| `schemas.py`, `openapi.py`, `dump_openapi.py` | typed request/response models and the OpenAPI document |
| `data.py` | Data folder info, backup to .zip (SQLite online backup + manifest), validated restore with an atomic swap (S9b) |
| `notices.py` | Serves the packaged `resources/notices.json` for Settings -> About (S9b) |
| `riso.py` | riso ink catalogue and colour helpers (S2.4b) |
| `zines/layouts.py`, `zines/model2.py` | freeform zine model v2: layouts, v1 -> v2 conversion, validation, riso conversion |
| `zines/derivatives.py` | image filters and per-ink separations (Pillow, cached derivative assets) |
| `zines/impose_pdf.py` | imposition of Chromium page PDFs with pypdf (+ reportlab marks), riso plates |

## Run
Data root: `SPECULATE_DATA_ROOT`, else `%LOCALAPPDATA%\Speculate\data-v2`. The service starts lazily on the first
`/v2` request (importing `wisp_slice.service` never touches disk). Dev server: `python -m wisp_slice` as before.
Tests (from `engine/`): `python -m pytest -p no:cacheprovider` (v2 only: `tests/v2`). Opt-in real Ollama smoke:
`SPECULATE_REAL_OLLAMA=1 python -m pytest tests/v2/test_real_ollama.py`.
Model providers are `OllamaEmbedder` profiles from `embeddings.py`, keyed by Ollama model name; tests inject a fake.

## Decisions where the spec was ambiguous / deviations
- **Error envelope**: `/v2` errors return `{"error":{code,message,details},"detail":{code,message,context}}`. The v1
  envelope is actually `{"detail":...}`, so both keys are sent (both are sent for compatibility).
- **Jobs**: `embed_job` rows in `speculate.sqlite` with the same lifecycle as `durable_jobs` (interrupted on restart,
  cancel, progress) rather than importing `DurableJobs`, which is bound to the v1 `candidate.sqlite3`.
- `variant_change.kind` also allows `undo` (with `undoes` = id of the undone change); undo appends, nothing is deleted.
  `page_break` changes store JSON offset arrays in before/after and null char offsets. `variant` also stores
  `base_text`/`base_page_breaks`; `paragraph_group` has `per_source`; `project` has `deleted_at`.
- Variant text is the replay of its append-only log from `base_text`; revision starts at 0 and +1 per change (including undo).
- **Binding**: `group_id` given at variant creation binds immediately; a child of a bound variant inherits the binding
  (a different `group_id` with such a parent gives 409). Failed cycle calls never bind.
- Candidate forms: `pos.py` `candidates()` (cap 100 per POS) over non-excluded members, merged by exact form, order =
  best score, count, lemma… Candidates equal to the original word are skipped. Cycle: original → cS → cS+1 → … (mod N) → original (`revert`),
  visiting every candidate exactly once. **The start offset S is per occurrence** (so different nouns do not all begin with the same top
  candidate): `crc32(variant_id | original.casefold() | occurrence) mod N`, where `occurrence` is the mark's stable `index` (or the index it is about to
  receive), never its character offset, which shifts when earlier words are swapped. Deterministic: the same variant and occurrence always start at
  the same stop; `prev` from the original goes to the last stop; `candidate.position` is the index in the candidate list (-1 on revert).
  `swap` = leaving the original, `cycle` = candidate to candidate.
- **Grammar around a swap** (`grammar.py`, the renderer's `src/lib/grammar.ts` carries the same rules): the candidates of a NOUN
  are limited to the number of the original (plural nouns for a plural, singular for a singular) when the group has any of that
  number, and an "a"/"an" right before the swapped word is fixed to fit its new first sound (an article the person swapped
  themselves stays). The article fix is part of the same change: `char_start` is the article's start, `before`/`after` hold the
  article and the word (e.g. "an apple" / "a craft"), and the mark covers the word alone (`text_ops._last_word`). One step in the
  log, one Undo, one Redo.
- `change_count` on a variant is the number of **changed words** against `base_text` (`text_ops.changed_word_count`), not the
  number of log entries: cycling one word through five candidates is 1. A variant that differs only in punctuation, spacing,
  formatting or page breaks counts 1, so it can still be reverted.
- Page numbers are 1-based (PDF page, or 1 + form feeds before the chunk for TXT); EPUB null. EPUB extracted text =
  selected story paragraphs joined by a blank line; `char_start/char_end` index it (TXT/PDF: the reader's document text).
- Editable text: max 100,000 characters (spaCy tag limit in `pos.py`). Page breaks are detected at form feeds and runs of
  3+ line breaks (offset = first char of the next page; text is unchanged; a short quoted epigraph at the very top stays with the poem); `detect_pages:false` disables, PDF pages
  always become breaks. Offsets are Unicode code points.
- Query `score` for axis = axis value; results add `axis_value`, `anchor_similarity`. In `per_source` mode `rank` is within the source.
- `POST /databases/{id}/query` accepts `include_all_scores: true` (opt-in, default false): the response then also carries `all_scores`, one float
  per chunk (rounded to 4 decimals) aligned to the order of `GET /databases/{id}/map` `points` (the index order) - the query score for text and
  arithmetic queries, the axis value for axis queries. It is built from the scores already computed (nothing extra is embedded) and is not kept in
  the run cache. The 2D chart uses it to plot non-retrieved passages at their real height.
- PDF drawing is serialised: reportlab keeps process-wide state and pdfium is not thread-safe, so imposition runs one at a time under
  `impose_pdf.RENDER_LOCK`; database access stays concurrent.
  The glyph check ignores control characters the layout never draws (LF, CR, tab, form feed).
- Query runs are cached in a 64-entry LRU (not exposed as an endpoint). Group creation re-runs the query; unknown fields
  (e.g. forged members) are rejected with 422.
- A `create` job that is cancelled or fails before embedding any source removes the (empty) database; later cancels keep embedded sources.
- Extra endpoints: GET `/v2/sources/{id}`, `/v2/collections/{id}`, `/v2/databases/{id}`, `/v2/projects/{id}`, DELETE `/v2/variants/{id}`.
- /v2 routes are in the OpenAPI schema with typed models (`schemas.py`); `app.openapi()` still returns the v1 contract (so `contracts/openapi.json` stays valid) and `python -m wisp_slice.v2.dump_openapi <out.json>` writes the /v2 document (also served at `GET /v2/openapi.json`). The behavioural contract is domain-spec.md.

## Zines (`v2/zines/`, phase P5a)
Endpoints: `GET/POST /v2/zines`, `GET/PATCH/DELETE /v2/zines/{id}` (PATCH needs `expected_revision`, else 409 `stale_revision`;
DELETE is the shared soft delete, restore through `/v2/trash/zine/{id}/restore`), `POST /v2/zines/{id}/assets` `{path}`,
`POST /v2/zines/{id}/impose` (the template renderer's `preview` and `export` endpoints were retired in S9c; `GET /v2/jobs/{id}` still resolves old `zjob_` ids), `GET /v2/zines/{id}/exports`. Migration 2 adds `zine.description` (ZL05/ZL07) and the `zine_job` table (embed_job's kind check
only allows embedding jobs). Exports go to `exports/<zine_id>/<export_id>/`, are recorded in `zine_export` (immutable) and
are never overwritten.

| Module | Role |
|---|---|
| `model.py` | field + page validation (templates composition, context, spread_pair, text_image, cover; delta text; fit; pinned revisions) |
| `house.py` | the house aesthetic as data (margins, 12-col grid, type scale, colours, theme lists, paper sizes); everything is in u = page width / 100 so a page keeps its proportions on any paper |
| `resolve.py` | render-time resolution (variant replayed to its pinned revision, group members, asset by sha256); trashed/missing references are refused |
| `ops.py` | draw ops (text, rect, line, circle) for the imposition marks and the one routine that draws them |
| `impose.py` | sheet geometry, panel cells and rotations, cut/fold/crop marks, scissors glyph, instruction strip, fold simulation |
| `service.py`, `jobs.py`, `assets.py`, `fonts.py` | CRUD, layouts, imposition, read-only access to old export jobs, PNG/JPEG import, fonts |

- **Pages hold references** (variant + pinned revision, group, asset sha256); content is frozen at the pinned revision (PS19).
  Deleted or missing references fail with 409 `zine_reference_deleted` / `zine_reference_missing` / `zine_asset_missing`, naming
  `page_index`, `frame_index` and the reference. Overflow, a word wider than its frame, or an unsupported glyph fail with 422
  `zine_text_overflow` / `zine_unsupported_glyph` (page, frame, sizes). Export validates synchronously before queueing, so the
  refusal is the POST response; nothing is shrunk, cut or substituted. Text is never altered: soft wraps only at whitespace; a form
  feed (page-break marker) and trailing blank lines are not drawn; a tab is four columns.
- **spread_pair**: a page entry that must sit on the left page of a spread (0-based odd index, so pages 2|3, 4|5...) and be
  followed by a `context` page whose group frame has `group_id: null`; the context resolves to the composition's bound group and
  uses the composition for passage styling.
- **Themes**: mark themes underline/block/rounded/cite_sup/cite_sub/strike_ghost come from the zine `theme` (`mark_theme`, `passage_theme`,
  `typography` compact|standard|large, `page_numbers`). cite themes list `index word` in the replaced-words gutter, or in a footnote list when
  the gutter is off. strike_ghost uses a 2.0 leading so the struck word fits between lines. Passage themes in print: hover_all = every
  matching form of a used word is highlighted, trail = the exact source occurrence, outline = boxed, margin_index = bold + the same index.
- **Imposition**: 4x2 panels, top row rotated 180, front cover bottom right (`impose.MINI8_CELLS`). Solid centre cut between columns 1
  and 2 with a scissors glyph, dashed folds on all other boundaries, corner crop marks, fold ticks, one-line strip in the bottom margin.
  The sheet is always landscape (a portrait custom size is rotated); margin = 5% of the short side, 9-16 mm; panels follow the paper
  aspect and the page layout is recomputed for that panel (minimum 25 mm). two_sheet16: sheet 1 "outer" = pages 1-4 + 13-16, sheet 2
  "inner" = 5-12, labelled "Sheet N of 2 - outer/inner".
- **Verification of page order**: `impose.simulate_sheet/simulate_booklet` read the booklet from panel positions and rotations only
  (centre-vertical crease = leaf hinge, outer verticals = spread gutters read left-to-right in each panel's own frame, top-row
  panels must be rotated 180, start at the cover cell). The tests export numbered pages, recover each page's cell and rotation from
  the PDF text (pypdfium2 and pypdf), simulate the fold and assert 1..N for mini8 and two_sheet16 on A4, Letter, A3, Tabloid and a custom size.
  The choice of the cover cell (bottom right) is the printed convention; it is not derivable from geometry alone.
- **Fonts**: Inter (OFL) is embedded. reportlab cannot use a variable TTF directly, so `fonts.py` instances wght 400/700 (opsz 14) from
  `wisp_slice/resources/fonts/inter/Inter-Variable.ttf` and `Inter-Italic-Variable.ttf` in memory with fontTools (about 1 s per face per
  process, nothing written or downloaded) and registers each as a static face. Lookup: `$SPECULATE_FONT_DIR`,
  `wisp_slice/resources/fonts/inter/` (the Godot theme folder is no longer searched). If none is found or fontTools is missing it falls back to the
  existing DejaVu Sans Mono print font (`Fonts.family` says which). The scissors glyph and rules are vector drawings (Inter has no U+2702).
- Not done / limits: image crop offsets (cover/contain only), `Original then transformed` text mode (PS20), per-export show/hide toggles
  (PS15) beyond the per-frame options, a spread-level preview (preview is one finished page), cancel mid-draw (checked between pages).

## Response shapes
Canonical for every client (the desktop app's API client and mock follow exactly this; `desktop/tests/contract/` asserts it
against the live engine **and** the mock, and compares their key sets). Rules that hold everywhere:
- **Every response is a non-empty JSON object** (`WispApiClient` treats an empty body, and any top-level `"detail"` on a 2xx, as a failure).
  `DELETE` of an entity returns `{"kind","id","deleted":true}` (the trash kind: `source`, `collection`, `db`, `group`, `text`, `variant`,
  `zine`, `project`); trash restore returns `{"kind","id","restored":true}`.
- Lists are `{"<plural>": [...]}` (`sources`, `collections`, `databases`, `groups`, `texts`, `projects`, `zines`, `models`, `chunks`, `changes`);
  only `GET /v2/trash` uses `{"items": [...]}`. Entities are wrapped under the singular key (`{"source": {...}}`, `{"collection": ...}`,
  `{"database": ...}`, `{"group": ...}`, `{"text": ...}`, `{"variant": ...}`, `{"project": ...}`, `{"chunk": ...}`, `{"job": ...}`).
- Timestamps are UTC ISO-8601 with milliseconds and `Z`. Ids are prefixed ULIDs (`src_`, `col_`, `edb_`, `job_`, `chk_`, `grp_`, `txt_`, `var_`, `chg_`, `prj_`, `qry_`).
  Fields typed `T?` below are always present and may be `null`.
- Errors (any non-2xx): `{"error":{"code","message","details"},"detail":{"code","message","context"?}}` (both keys, see Decisions).
- Job-starting calls return **202** `{"database": <database>, "job": <job>}` (`POST /databases`, `/databases/{id}/sources`, `/databases/{id}/embed-changes`;
  poll `GET /jobs/{id}` -> `{"job"}`; `DELETE /jobs/{id}` cancels -> `{"job"}`). Zine export returns `{"job": ...}` (zines module).

| Object | Fields |
|---|---|
| **source** | `id, path, format (txt/epub/pdf), sha256, size_bytes, title, authors[], tags[], metadata{}, status (ok/missing/changed), imported_at, deleted_at?`, **`collections [{id,name}]`** (active memberships), **`databases [{id,title}]`** (databases it is embedded in) |
| **collection** | `id, name, description, tags[], created_at, deleted_at?, member_count`, **`sources [source]`** (active members; present on every collection object, list included) |
| **job** | `id, db_id, kind (create/add/embed_changes), status (queued/running/completed/failed/cancelled/interrupted), progress {stage, completed, total, source_id?}, error {code,message}?, created_at, started_at?, finished_at?, updated_at` |
| **database** | `id, title, description, tags[], kind (sources/collection), collection_id?, model, model_digest, chunking {mode:"paragraph"} or {mode:"sentences",size}, dimension, pinned, sort_order, created_at, deleted_at?, member_count, chunk_count, out_of_date, pending_members, removed_members, latest_job (job)?`, **`source_titles [string]`** (embedded sources, embed order), **`collection_name`** (string, `null` unless kind=collection) |
| **chunk** | `id, db_id, source_id, seq, global_seq, text, char_start, char_end, page_start?, page_end?, section_label?`; `GET /chunks/{id}` adds `source_snapshot{title,authors,tags,metadata}, vector_batch, vector_row, neighbours{previous_id?,next_id?,global_previous_id?,global_next_id?}` |
| **hit** (query result, group member) | `rank, score, chunk_id, source_id, source_title, authors[], page_start?, page_end?, seq, global_seq, position (0..1), text`; group members add `excluded`; axis queries add `axis_value, anchor_similarity?`; `both` queries add `term_scores[]` |
| **group** | `id, name, description, db_id, query{}, query_text, model, top_n, per_source, created_at, deleted_at?, member_count, excluded_count`; get/create/patch add `members [hit+excluded]` |
| **text** | `id, title, authors[], tags[], metadata{}, sha256, page_breaks[int], origin_path?, created_at, deleted_at?, length`; create/get/patch add `original_text`; list adds `variant_count` (no `original_text`); get/patch add `variants [variant summary]`, `pages [{index,char_start,char_end}]` |
| **variant** | summary: `id, text_id, parent_variant_id?, name, group_id?, revision, mark_theme, passage_theme, created_at, updated_at, deleted_at?`, **`change_count`**, **`group_name?`**; full (every variant response) adds `current_text, page_breaks[], pages[], marks[], can_undo`; `GET /variants/{id}` (and only it, unless `tokens=false`) adds `tokens [{occurrence_id,char_start,char_end,text,pos?,is_word}]` |
| **change** | `id, variant_id, revision, kind (swap/cycle/revert/manual/page_break/undo), char_start?, char_end?, before, after, pos?, group_id?, chunk_id?, chunk_char_start?, chunk_char_end?, rank?, score?, undoes?, created_at`; `/changes` rows add `undone` |
| **project** | `id, name, description, tags[], created_at, deleted_at?, items [{item_kind (source/collection/db/group/text/variant/zine), item_id, added_at, name?, trashed, missing}]` (there is no `updated_at`) |

| Endpoint | Response |
|---|---|
| `GET /models` | `{models [{name, dimension, digest?, available, error?}], healthy, health {ok, endpoint, message}}` (digest is `name@digest`; `error` only when unavailable) |
| `POST /sources/import` (201) | `{sources [source + already_imported], errors [{path, code, message, context?}]}` |
| `POST /collections/import-folder` (201) | `{collection, sources [source + already_imported], unsupported [path], errors [...], left_out [path]}`. Body `{path, name?, prefer? both\|epub\|txt, author_from_folder?}`; subfolders are walked; with `prefer`, a book that sits in one folder in two formats is imported once |
| `POST /collections/import-folder/preview` | `{path, name, total_files, formats {ext: n}, subfolders, same_book_pairs, unsupported [path], unsupported_count, already_imported, would_import {both, epub, txt}, author_folders [name]}`; imports nothing |
| `POST /sources/import-details` | Body `{path (CSV), apply?, set_names?, overwrite?}` -> `{applied, rows, columns, detail_columns, matched_rows, matches [{row, title, author, by path\|title, fields, sources}], unmatched [{row, title, author, reason}], matched_sources, sources_changed, updated_sources}`. Rows match by file path (a `epub`/`txt`/`pdf`/`path` column), then title and author; without `apply` nothing is written |
| `POST /sources/estimate` | Body `{source_ids, chunking, model?}` -> `{sources [{id, words, passages, skipped}], words, passages, skipped, exact}`, counted from the extracted text |
| `GET /sources/{id}/cleanup` | `{source_id, min_passage_words, passages, kept_passages, skipped_count, counts {code: n}, skipped [{scope, code, reason, section, ordinal, char_start, char_end, words, excerpt}], has_more}`: what the shared cleanup step left out of embedding, and why |
| `POST /sources/{id}/passages/preview` | Body `{chunking, model?, exclusions?}` (omit `exclusions` for the saved ones) -> `{source_id, title, format, chunking, total_words, passage_count, passage_words, left_out_words, flagged, items [card or gap], truncated, outline [{index, label, kind, start, end, words, paragraphs, passages, state in/partly/out, suggested {code, reason}?, put_back}], markers {start?, end?}, exclusions, stale, changed, text_length}`. A card is `{kind passage, n, start, end, words, text, section, flags, notes, split}`; a gap (text left out between cards) is `{kind gap, start, end, words, excerpt, causes [{kind start/end/section/passage/suggestion, reason, start, end, code, scope, label}]}`. Nothing is written |
| `GET /sources/{id}/exclusions`, `PUT /sources/{id}/exclusions` | What the source leaves out, saved with the source (never with one database): `{exclusions {start, end, sections [{start, end, hash, probe, include}], passages [...]}, stale, has_exclusions, databases [{id, title}]}`. `databases` lists the databases whose passages of this source no longer match. Everything is anchored to text positions (with a fingerprint, so a changed file finds the text again or reports it stale), never to chunk numbers or pages |
| `GET /databases/{id}/passage-changes` | `{db_id, up_to_date, sources [{source_id, title, kept, added, removed, blocked_by_groups, error}]}`: what updating would do to each source whose saved exclusions changed since the database was made |
| `POST /databases/{id}/refresh-passages` | Body `{source_ids?}` -> `202 {database, job}`: re-cuts the passages with the saved exclusions; only passages whose text changed are embedded (the same text keeps its row and vector). Refused (`passages_in_use`) while a saved group uses a passage that would go |
| `POST /databases` option `options` | `{hide_names?, clustering?}` (booleans, both default false). `hide_names`: names of people and places are replaced by neutral words in the text sent to the embedder only (passages are stored and shown as written; queries are embedded as written). `clustering`: every passage is also embedded under the model's `clustering: ` instruction; the second vectors (`vectors/<db>/<batch>.cluster.npy`, same rows as `<batch>.npy`) arrange the map and regions only, searches keep the `search_document:` vectors. `422 clustering_not_supported` for a model without the instruction (`GET /models` says `clustering`). `GET /databases` and `/databases/{id}` return `options` |
| `POST /databases/{id}/rebuild` | Body `{options}` -> `202 {database, job}`: re-embeds the existing passages under other options. Chunk rows (and so saved groups) are updated in place, never replaced; all new vectors are written first and one transaction switches over, so a failure or cancel changes nothing. Reuses the search vectors when only `clustering` changes, embeds nothing when it is only switched off. `409 options_unchanged`. The job is an `embed_changes` job whose progress carries `rebuild` |
| `POST /sources/estimate` option `options` | adds `embedding_passes` (2 with clustering), `vector_bytes` and `hide_names` to the estimate |
| `GET/PATCH/POST verify,relink /sources...` | `{source}`; list `{sources}`; `GET /sources/{id}/text` -> `{source_id, text, offset, next_offset?, total}` |
| collections | list `{collections}`; create (201), get, patch, `POST /members`, `DELETE /members/{source_id}` -> `{collection}` |
| `GET /databases/{id}/chunks` | `{db_id, total, offset, limit, chunks}`; `GET /chunks/{id}` -> `{chunk}` |
| `GET /databases/{id}/map` | `{db_id, chunk_count, model, cached, points [{chunk_id,x,y,z,source_id,seq}], edges [[i,j]] , k}` (edges and k only with `edges=true`, the default) |
| `POST /databases/{id}/query` | `{query_id, db_id, display, query{}, model, top_n, per_source, diversify, results [hit], axis? {negative,positive,anchor?}, all_scores? [float]}` (`all_scores` only with `include_all_scores:true`: one float per chunk in `map.points` order; axis value for axis queries) |
| `POST /compare` | `{cells [{index, group_id?, db_id, display, model, top_n, results [hit], query_id (query cells only)}], overlap {size, matrix [[{shared[chunk_id], count, jaccard}]]}}` |
| groups | list `{groups}`; create (201), get, patch -> `{group}`; `GET /groups/{id}/lexicon` -> `{group_id, lexicon {POS: [{form, lemma, occurrences [{chunk_id,char_start,char_end,rank?,score?}]}]}}` |
| saved labels | `GET/POST /databases/{id}/labels` -> `{labels}` / `{label}` (201); `GET/PATCH/DELETE /labels/{id}`; `{label {id, db_id, name, description, like_count, unlike_count, seed {field, field_label, value, label, others_as_counter, like_source_count, unlike_source_count} or null, created_at, updated_at, like?, unlike?}}` (`like` and `unlike`, the passage ids, on get, create and patch). `GET /labels/{id}/scores?top=10` -> `{label_id, db_id, model, passage_count, scored_count, counts {like, unlike, seed_like_passages, seed_unlike_passages, gone, licence, used_like, used_unlike}, confidence {level few\|some\|many\|book, notes}, percentile [one per map point in map order, 0-100 or null for licence text], top [{chunk_id, source_id, source_title, text, score, percentile}], bottom [...]}` |
| texts | list `{texts}`; create (201; `path` may be a TXT, Markdown, EPUB or PDF file, Markdown gives title and poet), get, patch -> `{text}`; `POST /texts/import-folder` `{path, preview?}` -> `{preview, found, would_add, texts, already_imported, skipped, errors}`; `POST /texts/{id}/variants` (201) -> `{variant}` |
| variants | get, patch -> `{variant}`; `POST tag` -> `{variant_id, revision, tokens}`; `edit`, `page-breaks`, `undo` -> `{variant, revision, change}`; `cycle` -> `{variant, revision, change, candidate {position,count,form,original,pos}, source_chunk {chunk_id,char_start,char_end,rank?,score?}?}`; `GET changes` -> `{variant_id, changes}` |
| projects | list `{projects}`; create (201), get, patch, `POST/DELETE /items` -> `{project}`; `POST /projects/{id}/items/bulk` `{items [{item_kind, item_id}]}` -> `{project_id, results [{kind, id, ok, already, error?}], done, already, failed}` (one request; already-in-project is done) |
| trash | `GET /trash` -> `{items [{kind, id, name, deleted_at}]}`; restore -> `{kind, id, restored:true}`; `POST /trash/bulk` `{action: delete\|restore, items [{kind, id}]}` -> `{action, results [{kind, id, ok, already, error?}], done, already, failed}` (one request, one commit; an item already in the wanted state is done; `bulk.py`) |

Fields in **bold** were added for the Godot screens (counts and names they display): `source.collections/databases`,
`collection.sources` on lists, `database.source_titles/collection_name`, `models.health`, `variant.change_count/group_name`.
Tests: `tests/v2/test_response_shapes.py` (engine side) and the contract test (client side, below).

### Contract test
`npm run contract:real` (in `desktop/`) starts `tests/v2/serve_fake_engine.py` (this service, temp data root, deterministic fake
embedder named `fake-embed`, no Ollama) and runs the contract suite against it and against the mock, comparing the key sets they
return. Real-Ollama: `SPECULATE_REAL_OLLAMA=1 python -m pytest tests/v2/test_real_ollama.py`.
