# Speculate redesign — domain model and API contract (v2)

This document is the contract between the engine and its client, the Electron app (`spikes/rapid_epub_slice/desktop`). The earlier Godot client is retired; where this file says "the Godot client" it describes history.

> **Release addendum (S2, S9b).** The sections at the end of this file ("S2 additions", "S9b additions") extend this contract for the Electron frontend: OpenAPI, tag registry, search/recents/trash, format layer, freeform zine model v2, imposition from Chromium PDFs, riso mode, then data folder, backup/restore and licence notices. Everything above still holds for the Godot client; additions are backward compatible. Where an older paragraph describes Godot-only behaviour (the v1 template pages, `preview`, `export`), those were **retired in S9c**: see "Zine model version" below.

## Decisions (2026-11-16)

| Topic | Decision |
|---|---|
| Existing data | **Fresh start.** New data root and schema. Old Wisp/Speculate data is left untouched on disk and never loaded or modified. |
| Collection changes after embedding | **Frozen snapshot.** A collection database records the members it embedded. When the collection gains members the DB shows "out of date" and offers **Embed changes**, which embeds only the new members with the DB's own chunking and model. Removed members stay in the DB, flagged `removed_from_collection`. |
| Variant ↔ group rule | **Bind on first swap.** A variant starts unbound; free typing is allowed and logged as `manual`. The first word swap binds it to that paragraph group permanently. Swapping from a different group is refused; the UI offers "Create variant with this group". |
| Zine formats | **8-page one-sheet**, **16-page two-sheet**, and **reader PDF**. Imposed formats print on any paper size with cut and fold marks; no glue or staples. |
| Rich text | No Quill. Native Godot. Variant text stays plain exact Unicode; zine text frames use a small delta format (text + style runs). |

Defaults (open to revision):
- Source files are referenced **in place** by absolute path + SHA-256. Missing/changed files are flagged; a **Relink** action points to a new path (hash must match, or the user accepts the change explicitly, which affects future embeddings only).
- A loose-sources DB can't take a collection; a collection DB can't take loose sources.
- A paragraph group is exactly the top-N results of one query, minus any excluded results. No manual additions. Immutable once saved.
- 2D chart: x = position in source (chunk sequence, normalised per source, one lane per source); y = similarity score; rank labels on the retrieved points.
- An editable text's pages come from form-feed characters or `\n\n\n` page breaks in the imported file, plus manual page breaks added in Speculate. Page breaks belong to the text and to each variant.
- A Compose page holds one editable text or variant on the left and its bound (or chosen) paragraph group on the right. Other texts open as tabs.
- Projects stay as optional containers that reference items. They own nothing.

## Data root

`%LOCALAPPDATA%\Speculate\data-v2\` (override with the `SPECULATE_DATA_ROOT` env var; tests always use a temp dir).
`speculate.sqlite`, `vectors/<db_id>/<batch_id>.npy` (append-only float32), `projections/<db_id>/<chunk_count>-<model>.npy`, `assets/<sha256>.<ext>` (zine images), `exports/<zine_id>/<export_id>/…`, `trash/`. Single-writer lock file. WAL mode. Schema version table, version 1.

## Entities (SQLite)

IDs are prefixed ULID-style strings (`src_…`, `col_…`, `edb_…`, `chk_…`, `grp_…`, `txt_…`, `var_…`, `chg_…`, `prj_…`, `zin_…`). All timestamps are UTC ISO-8601. `tags` is a JSON array of strings. `metadata` is a JSON object of string → string.

- **source_text**: id, path, format (`txt|epub|pdf`), sha256, size_bytes, title, authors (JSON array), tags, metadata, status (`ok|missing|changed`), imported_at, deleted_at. Unique (path) among non-deleted rows. Import never copies the file.
- **collection**: id, name, description, tags, created_at, deleted_at. **collection_member**: collection_id, source_id, added_at, removed_at. Importing a folder creates a collection named after the folder; from then on it has no link to the folder.
- **embedding_db**: id, title, description, tags, kind (`sources|collection`), collection_id (null unless kind=collection), model (Ollama model name), model_digest, chunking (JSON: `{"mode":"paragraph"}` or `{"mode":"sentences","size":N}`, 1 ≤ N ≤ 50), dimension, pinned, sort_order, created_at, deleted_at.
- **db_member**: db_id, source_id, source_sha256_at_embed, chunk_count, embedded_at, removed_from_collection (bool).
- **chunk**: id, db_id, source_id, seq (0-based within source), global_seq (within db), text, char_start, char_end (in extracted source text), page_start, page_end (nullable), section_label (nullable), vector_batch, vector_row. Each chunk carries **denormalised snapshots** of source title, authors, tags and metadata taken at embed time (`source_snapshot` JSON). This is what the direction means by "with each chunk it stores the source text name, authors, tags and metadata, chunk number and page".
- **embed_job**: durable job record (reuse the existing durable-job module): id, db_id, kind (`create|add|embed_changes|layout`; `layout` since schema v8), status, progress, error, timestamps.
- **query_run** (not persisted unless saved as a group; kept in an LRU cache): db_id, query spec, model, results.
- **paragraph_group**: id, name, description, db_id, query (JSON spec, see below), query_text (display string), model, top_n, created_at, deleted_at. **group_member**: group_id, chunk_id, rank (1-based), score, excluded (bool).
- **editable_text**: id, title, authors, tags, metadata, original_text (exact), sha256, page_breaks (JSON array of char offsets), origin_path (nullable), created_at, deleted_at. The original is immutable.
- **variant**: id, text_id, parent_variant_id (nullable), name, group_id (nullable; **set once on first swap, never changed**), current_text, page_breaks, revision (int), mark_theme, passage_theme, created_at, updated_at, deleted_at.
- **variant_change** (append-only): id, variant_id, revision, kind (`swap|cycle|revert|manual|page_break`), char_start, char_end (in the text before the change), before, after, pos (spaCy coarse POS), group_id, chunk_id, chunk_char_start, chunk_char_end, rank, score, created_at. Every swap/cycle records the exact chunk and offset the replacement word came from.
- **project**: id, name, description, tags, created_at. **project_item**: project_id, item_kind (`source|collection|db|group|text|variant|zine`), item_id, added_at.
- **zine**: id, title, format (`mini8|two_sheet16|reader`), page_size (`A4|Letter|A3|Tabloid|custom`; for reader, the finished page size `A5|A6|half_letter|custom`), custom_mm (JSON), theme (JSON: mark_theme, passage_theme, typography preset), pages (JSON, see Zine), revision, created_at, updated_at, deleted_at.
- **zine_export**: id, zine_id, revision, kind (`reader|imposed`), paper, path, sha256, created_at.

### Invariants enforced in the engine (and tested)
1. `variant.group_id`, once non-null, never changes. A swap/cycle with a different group → HTTP 409 `variant_bound_to_other_group`.
2. A swap/cycle candidate must come from a non-excluded member chunk of the group, with the same coarse POS as the target word.
3. A collection DB only contains members of its collection; a sources DB never references a collection.
4. Adding to an existing DB uses that DB's model and chunking; the request may not specify either.
5. Saved groups, variant changes and exports are never mutated. Deletion is soft (trash) and restorable.
6. Source files are never written, moved or copied by Speculate.

## Query spec

```json
{"kind": "text", "text": "fog city"}
{"kind": "arithmetic", "terms": [{"text": "scifi", "weight": 1}, {"text": "gorilla", "weight": 1}, {"text": "Philippines", "weight": -1}]}
{"kind": "axis", "negative": "calm", "positive": "violent", "anchor": "sea"}
{"kind": "both", "terms": ["sea", "grief"]}
{"kind": "examples", "like": ["chk_..."], "unlike": ["chk_..."]}
{"kind": "contrast", "target": ["src_..."], "against": ["src_..."]}
{"kind": "surprise", "scope": "neighbours", "near": "sea"}
{"kind": "region", "level": "coarse", "region": 2, "label": "machines · bodies · repair"}
```
`text` covers single words and phrases. `arithmetic` reuses `arithmetic.py`. `axis` ranks by projection onto (embed(positive) − embed(negative)), optionally restricted to the top-200 by similarity to `anchor`; results report both the axis value and the anchor similarity. Display strings: `"fog city"`, `scifi + gorilla − Philippines`, `calm ↔ violent (near "sea")`. Axis results rank toward the positive pole (rank 1 = highest axis value).

- `both` (2-4 terms): score = the minimum cosine to any term, so a passage must match all; hits carry `term_scores[]` in term order. Display `sea & grief`.
- `examples` (`like` 1-20 passage ids, `unlike` 0-20; unknown id -> 422 `unknown_passage`): query vector = normalize(mean(like) − 0.5 × mean(unlike)); the example passages are left out. Display `like 3 passages, not 1`.
- `contrast` (`target` source ids, `against` optional = the rest of the database; empty, overlapping or unknown -> 422 `invalid_contrast`): score = cosine of each target passage with normalize(centroid(target) − centroid(against)); only target passages are ranked. Display `Salt Atlas vs the rest`.
- `surprise` (`scope` `neighbours` | `book`, optional `near` = restrict to the 200 passages most similar to that text): score = 1 − cosine with the mean of up to 3 passages either side in the same source (passages with no neighbours are skipped) or with the source centroid. Display `surprises (against neighbours) about "sea"`.
- `region` (`level` `coarse` | `fine`, `region` an id from `GET /databases/{id}/regions`, optional `label` kept for the display): the passages of one Overview region, ranked by cosine to the centre of the region's own passages (most central first). A bad level or id is 422 `invalid_query`; an id the regions no longer hold is 422 `unknown_region`; regions not ready (still computing, too few passages) is 409 `regions_unavailable`. Display `region: machines · bodies · repair` (or `region 2` without a label). Saved as a group it freezes the top `top_n` (at most 100, as for every group); the spec holds ids that change when the layout does, so it is not meant to be re-run later.
- `bridge` (optional `level` `coarse` | `fine`, default `fine`; optional `between` two different region ids of that level; optional `labels` two names for the display): **Bridges**, passages whose nearest neighbours split between two regions, best bridge first. A passage's **bridge score** is the smaller of its two largest neighbour-region shares (the k = 15 neighbours of the saved graph, `v2/graph.py`), counted only when the second share is at least 30 %; other passages are not candidates. With `between`, the score is the smaller of the shares of those two regions, whatever else the passage's neighbours do. Each result carries `bridge: {regions: [a, b], shares: [share a, share b]}` and `score` is the bridge score. It respects `only_sources` and `must_contain` like every kind. Display `bridges between regions`, or `bridges between sea and city` (`region 3 and region 5` without labels). Needs the regions: a bad level or pair is 422 `invalid_query`, an id the regions no longer hold 422 `unknown_region`, regions not ready 409 `regions_unavailable`. Like `region`, the spec holds ids that change when the layout does.
- Option `diversify` (any kind, default false, echoed in the response): the top 10 × top_n candidates (at most 1000) are re-ranked with MMR, λ = 0.7, score min-max normalised in the pool; per_source diversifies within each source. Ranks are the MMR order. Saved groups store the spec, not the option.

Retrieval: exact cosine over the whole DB with NumPy (reuse `engine.py` ranking). `top_n` is 1–100, default 10. The per-source mode ranks within each source and returns top_n per source.

## REST API (`/v2`, same loopback auth/handshake as v1)

Errors use the existing envelope `{"error": {"code", "message", "details"}}`.

Sources
- `POST /v2/sources/import` `{paths:[...]}` → inspected source list (title/authors guessed from metadata; never copies).
- `POST /v2/collections/import-folder` `{path, name?}` → collection + imported sources (supported files, recursive).
- `GET /v2/sources?q=&tag=` · `PATCH /v2/sources/{id}` (title, authors, tags, metadata) · `POST /v2/sources/{id}/relink` `{path, accept_changed?}` · `POST /v2/sources/{id}/verify` · `DELETE /v2/sources/{id}` (to trash) · `GET /v2/sources/{id}/text?offset&limit`.

Collections
- `GET/POST /v2/collections` · `PATCH/DELETE /v2/collections/{id}` · `POST /v2/collections/{id}/members` `{source_ids}` · `DELETE /v2/collections/{id}/members/{source_id}`.

Models and databases
- `GET /v2/models` → Ollama embedding models + health (reuse existing model discovery).
- `GET /v2/databases?q=&tag=` → each with member count, chunk count, model, chunking, `out_of_date` flag and `pending_members` for collection DBs.
- `POST /v2/databases` `{title, description?, tags?, model, chunking, source_ids? | collection_id?}` → 202 + job.
- `POST /v2/databases/{id}/sources` `{source_ids}` → 202 + job (kind=sources only).
- `POST /v2/databases/{id}/embed-changes` → 202 + job (kind=collection only).
- `PATCH /v2/databases/{id}` (title, description, tags, pinned, sort_order) · `DELETE /v2/databases/{id}`.
- `GET /v2/jobs/{id}` · `DELETE /v2/jobs/{id}` (cancel).
- `GET /v2/databases/{id}/chunks?offset&limit` · `GET /v2/chunks/{id}` (text + full snapshot + neighbours' ids).
- `GET /v2/databases/{id}/map?edges=&layout=auto|umap|pca` → one point per chunk `{chunk_id, x, y, z, source_id, seq}` plus an optional kNN edge list (k=3, index pairs in embedding space, so the same for every layout). The PCA projection ("Broad spread") is cached per DB chunk count. The response also says which arrangement `points` holds: `layout` (`"umap"` similar together | `"pca"` broad spread), `layout_status` (`ready` | `computing` | `failed` | `unavailable`) and `layout_job_id` (the running layout job, while `computing`).
  - `auto` (default) and `umap` return the UMAP layout once it is ready and PCA until then; `pca` always returns the PCA points, exactly as before the layout existed. A bad value is 422 `invalid_request`.
  - A database below 50 passages is too small for UMAP: `layout: "pca"`, `layout_status: "unavailable"`, no job. `unavailable` also follows a cancelled layout job.
  - Asking for `auto` or `umap` with no current layout and none running queues a layout job (so a database embedded by an older version gets one on first view). A job that failed or was cancelled in this engine session is not queued again by `auto`; `umap` retries it.
  - The layout job (`embed_job.kind = 'layout'`, schema v8) is also queued by the engine when a `create`, `add` or `embed_changes` job completes. It runs on the same single worker, so it queues behind embedding. Progress stages `neighbours` (0), `layout_3d` (35), `layout_2d` (85), `regions` (95), `complete` (100), `total` 100; `check()` runs between stages and a fit already running cannot be interrupted. `GET /v2/jobs/{id}` and `DELETE /v2/jobs/{id}` work as for any job. A layout job never appears as a database's `latest_job`.
  - Layout files live in `projections/<db_id>/` as `<count>-<model>-<chunk-id hash>.umap3.npy` (count x 3), `.umap2.npy` (count x 2, from the same neighbour graph), `.nn_idx.npy` and `.nn_dist.npy` (the 15-neighbour cosine graph), `.pagerank.npy` (PageRank of that graph, from the layout job; computed on request for a layout saved without it, and removed whenever a new layout is saved) and `.layout.json` (the manifest: algorithm and version, umap-learn version, parameters, seed 1337, count, model, chunk hash). A manifest that differs from the current values means recompute; files of older states are removed when a new set is written. UMAP is imported only inside the job.
- `GET /v2/databases/{id}/regions` → the regions of the 2D layout, for the Overview and the 3D "Regions" labels: `{db_id, chunk_count, status, job_id, grid, levels, regions, point_region, point_region_coarse, points2d}`.
  - `status` is `ready` | `computing` | `failed` | `unavailable`, as for the map. Until it is `ready` (a layout still computing, a failed or cancelled layout job, fewer than 50 passages) `levels`, `regions` and both point arrays are empty and `grid` is null; `job_id` names the running layout job. A layout from before regions existed gets them computed on the first request (about a second at 20k passages).
  - **Method** (`v2/regions.py`, numpy and scipy only): the 2D layout is counted into a 256 x 256 grid of square cells over its padded bounds, blurred with `scipy.ndimage.gaussian_filter` (sigma in cells shrinks as passages grow: `2.2 * (20000 / n) ** 0.3`, clamped to 1.5-9; the coarse level blurs 2.4 times as much), thresholded at a fraction of the peak (coarse 0.08, fine 0.14) and split with `scipy.ndimage.label`. A passage takes the region of its cell, or -1 in sparse areas. Regions under 1 % of the passages (and under 3) are dropped. Region ids are unique across both levels (coarse first, each level ordered by size).
  - `levels`: `[{level: "coarse"|"fine", threshold, sigma, contours: [{region, density, closed, points: [[x, y], ...]}]}]`. Outlines come from a marching-squares function (`regions.marching_squares`, no scikit-image) at 2 (coarse) or 3 (fine) fractions of the peak, simplified to within 0.45 cells; `density` 0 is the region's edge, higher values lie nearer its peak. Points are in the 2D layout's coordinates. A contour touching the grid's edge is open (`closed: false`).
  - `regions`: `{id, level, parent, size, share, label, words, center2, center3, peak, example, sources}`. `label` is the top three `words` joined with " · " (empty when nothing stands out). `center2` and `center3` are the means of the members in the 2D and the 3D similarity layouts; `peak` is the density peak in 2D; `example` is `{chunk_id, source_id, text, pagerank}` of the region's **central passage**, the member with the highest PageRank on the saved neighbour graph (`v2/graph.py`; text cut at 280 characters; `pagerank` is its score, and the example falls back to the member nearest the peak only when no graph is given); `sources` the top three by count `{source_id, title (the passage's source_snapshot title), count}`; `parent` is a fine region's coarse region (the one most of its members belong to).
  - `point_region` (fine ids) and `point_region_coarse` (coarse ids) hold one entry per passage in map order, -1 for none. `points2d` is the 2D layout itself, flat `[x0, y0, x1, y1, ...]` rounded to 3 decimals in the same order and coordinates as the contours (the map's `points` hold the 3D layout only).
  - **Labels** (`v2/vocab.py` is the shared tokenizer: lower-case words of 3+ letters, English stop words dropped, plurals folded `bodies` -> `body`, shown as the commonest real form): class-based TF-IDF of those words, each region against the whole database (the passages outside any region form one more class), weighted by the share of the word's occurrences that fall in the region. A word needs two occurrences and 2 % of the region's passages. spaCy POS tagging was measured and rejected (about 62 s for 20k passages against about 0.8 s for the tokenizer route).
  - Cached as `projections/<db_id>/<count>-<model>-<hash>.regions.json` with the manifest it was computed from (`layout`) and `regions_version`; a different manifest or version means recompute, and writing a new layout removes the file. The layout job writes it as its last stage.

Observe
- `POST /v2/databases/{id}/query` `{query, top_n, per_source?}` → `{query_id, display, results:[{rank, score, chunk_id, source_id, source_title, authors, page_start, page_end, seq, global_seq, position (0–1 within source), text}] , axis?}`.
- `POST /v2/databases/{id}/query` also takes the **filters** `only_sources` and `must_contain` (below). When either is given the response carries `filters: {only_sources, must_contain, matching_passages, must_contain_words?}`.
- `GET /v2/databases/{id}/facets` (below) feeds the Observe Filters panel.
- `POST /v2/databases/{id}/keywords` → **Distinctive words** for one selection: `{db_id, method: "weighted_log_odds", selection: {kind, passages, words}, rest: {passages, words}, words: [{word, count, rest_count, passages, score}]}`. The body names one selection: `region` `{level, region}` (optionally narrowed by `only_sources` and `must_contain`), or `only_sources` and/or `must_contain` alone (the passages the filters leave), or `group_id` (its non-excluded members), or `chunk_ids`; mixing a group or passages with anything else is 422 `invalid_selection`, naming nothing is 422 `invalid_selection`. Optional `limit` (1-100, default 30) and `min_count` (default 2, or 1 for a selection of fewer than 3 passages). Everything else in the database is "the rest". Words come from `v2/regions.Corpus` (the tokenizer the region labels use: `vocab.py` stop words and plural folding, so `count` includes plurals and `word` is the commonest written form); the score is the weighted log-odds ratio with an informative Dirichlet prior (Monroe, Colaresi and Quinn 2008), a z-score, so a word seen once in a small selection does not outrank one used often; only words used more, per word, in the selection are returned, best first. An empty selection, or one that is the whole database, returns an empty list. Errors: 422 `unknown_region`, `unknown_passage`, `unknown_source`, `invalid_must_contain`, `invalid_request` (bad `limit`, unknown field), 404 `group_not_found`, 409 `regions_unavailable` (a region selection before the layout is ready). The word counts are built once per database (about 0.4 s at 20,000 short passages; kept in memory) and a selection is scored in milliseconds. A word is not the same as a search for **Distinctive passages** (`contrast` queries): that finds passages.
- `POST /v2/compare` `{cells:[{db_id, query, top_n, only_sources?, must_contain?} | {group_id}]}` (max 9) → per-cell result lists + overlap matrix (shared chunk ids, Jaccard).

Paragraph groups
- `POST /v2/groups` `{name, description?, db_id, query, top_n, per_source?, excluded_chunk_ids?, only_sources?, must_contain?}`. The engine re-runs the query and freezes ranks/scores, so the client can't forge membership.
- `GET /v2/groups?db_id=` · `GET /v2/groups/{id}` (members with text) · `PATCH /v2/groups/{id}` (name, description only) · `DELETE /v2/groups/{id}`.
- `GET /v2/groups/{id}/lexicon` → POS-grouped candidates (reuse `pos.py`): `{pos: [{form, lemma, occurrences:[{chunk_id, char_start, char_end}]}]}`.

Editable texts and variants
- `POST /v2/texts` `{title, authors?, text}` or `{path}` (UTF-8 TXT / text-bearing PDF / EPUB story text; copied in as text, since editable texts are owned by Speculate) · `GET /v2/texts` · `GET/PATCH/DELETE /v2/texts/{id}`.
- `POST /v2/texts/{id}/variants` `{name?, parent_variant_id?, group_id?}` · `GET /v2/variants/{id}[?revision=N]` (current text, pages, tokens with POS, change marks; see "Reading a variant at a past revision") · `PATCH /v2/variants/{id}` (name, mark_theme, passage_theme).
- `POST /v2/variants/{id}/tag` → token list `[{occurrence_id, char_start, char_end, text, pos, is_word}]` for the current revision.
- `POST /v2/variants/{id}/cycle` `{expected_revision, char_start, char_end, group_id, direction: "next"|"prev"}` → new revision, applied change, candidate list position, source chunk span. The first call binds the group (invariant 1). Cycling past the last candidate returns to the original word (kind=`revert`).
- `POST /v2/variants/{id}/edit` `{expected_revision, char_start, char_end, replacement}` → manual change.
- `POST /v2/variants/{id}/page-breaks` `{expected_revision, offsets}`.
- `GET /v2/variants/{id}/changes` → full history; `POST /v2/variants/{id}/undo`.

Projects
- `GET/POST /v2/projects` · `PATCH/DELETE /v2/projects/{id}` · `POST/DELETE /v2/projects/{id}/items`.

Zines
- `GET/POST /v2/zines` · `GET/PATCH/DELETE /v2/zines/{id}` (PATCH carries `expected_revision` + the full `pages` JSON).
- `POST /v2/zines/{id}/assets` (image upload by local path, copied into `assets/`, PNG/JPEG).
- ~~`POST /v2/zines/{id}/preview`~~ — **removed in S9c** (the freeform pages are drawn and printed by the desktop app).
- ~~`POST /v2/zines/{id}/export`~~ — **removed in S9c**; print the pages to PDF and use `POST /v2/zines/{id}/impose`. (`GET /v2/jobs/{id}` still resolves old `zjob_` ids, read-only; `DELETE` returns the job unchanged.)

Trash
- `GET /v2/trash` · `POST /v2/trash/{kind}/{id}/restore`.

## Zine page model

`pages` is an ordered array. Page count must equal the format's count: mini8 = 8 (front cover, 6 inside, back), two_sheet16 = 16, reader = 1–64.
Each page has `{template, frames:[...]}`. Templates enforce the house layout (margins, grid, typographic scale) and are the "rigidity":
- `composition`: one `variant` frame (variant_id, revision pinned at insertion, text page index, show marks), with an optional `replaced_words` gutter (the original words beside each line, as in Figma frame 7).
- `context`: one `group` frame (group_id, which members, show scores/pages/source) and a footer with the query + model.
- `spread_pair`: a composition page whose facing page is automatically the matching context page.
- `text_image`: up to two `text` frames (delta: `{text, runs:[{start,end,bold,italic,underline,size_step}]}`, size_step ∈ {-1,0,1,2}) and one `image` frame (asset sha256, fit `cover|contain`).
- `cover`: title, subtitle, optional image.
Frames sit in template slots; users can't place free x/y coordinates. They can swap templates, reorder pages, choose which editable-text page fills a composition frame, and pick mark and passage themes from the shared theme list.

Imposition:
- **mini8**: one sheet, landscape, 4×2 panels; the top row is rotated 180°; one cut along the centre horizontal between the two middle panels; fold marks on every panel boundary. Cut lines are solid with scissors glyphs; fold lines are dashed. Crop marks sit at the sheet corners, with a printed one-line instruction strip in the outer margin. The layout scales to any paper; the panel aspect follows the paper.
- **two_sheet16**: two sheets, each 4×2 like mini8, nested; sheet 2 carries pages 5–12. Each sheet has its own instruction strip ("Sheet 1 of 2 — outer").
- **reader**: sequential pages at the finished size, no marks.
All text is embedded vector text (keep the existing licensed print-font approach; register Inter if its OFL files are present). Export refuses (does not silently alter) overflowing text, unsupported glyphs, or missing assets, and reports the page and frame.

## Change-mark and passage themes (shared by Compose and Zine)

Mark themes for changed words: `underline` (2px, offset), `block` (rectangular fill, inverted text), `rounded` (rounded pill), `cite_sup` (superscript index `¹ ²…` after the word, with a margin/footnote list mapping index → replaced word), `cite_sub` (subscript variant), `strike_ghost` (the replaced word drawn struck-through and faded above the new one). Each change gets a stable index = order of first change in that variant.
Passage themes for the group panel: `hover_all` (hovering a word in the text highlights every matching form in the passages), `trail` (the passage word just cycled to is highlighted, earlier ones fade), `outline` (boxed source words), `margin_index` (source words get the same citation index as in the text).
Colours come from the Figma ink/grey ramp plus one accent per theme (blue `#1e40af` on `#dbeafe`, green `#166534` on `#dcfce7`); there's no other colour.


---

# S2 additions

All shapes below are the wire format. Errors always use the envelope `{"error": {"code", "message", "details"}, "detail": {...}}`; codes are listed per feature. "422" validation errors that come from malformed JSON bodies use `invalid_request` with `details.errors` (`[{location, message, type}]`). Revisions are the optimistic-concurrency counters already used elsewhere: `expected_revision` (alias `revision` on the new variant endpoints) must equal the current revision or the engine answers 409 `stale_revision` with `details.current_revision`.

## S2.0 OpenAPI

* `python -m wisp_slice.v2.dump_openapi <out.json> [--all]` builds the app (no Ollama, no server, no data folder) and writes the `/v2` document (OpenAPI 3.1, `security: LaunchBearer`). `--all` also includes v1. The same document is served at `GET /v2/openapi.json` (Bearer like every other route).
* Every `/v2` route is in the schema with `operationId = "v2_<handler name>"`, a tag (first path segment), a typed response model for its success status and `ErrorEnvelope` for 422 and `default`. The image route `GET /zines/assets/{id}` declares `image/png` (and `image/jpeg` for the original) binary bodies. `mark_theme` and `passage_theme` (variant responses and `PATCH /variants/{id}`) are string enums generated from the engine's own lists (`underline, block, rounded, cite_sup, cite_sub, strike_ghost` / `hover_all, trail, outline, margin_index`). Change `kind` stays a plain string.
* Request models are *lenient on purpose*: every property is optional in the schema and typed precisely (`WithJsonSchema`), but the engine's own validators still produce the specific error codes. Generated clients should therefore treat all request properties as optional and rely on the documented errors for what is required.
* The v1 document (`GET /openapi.json`, `contracts/openapi.json`) is unchanged: `app.openapi()` returns the v1 contract only; `app.openapi_v2()` returns the `/v2` one.
* Models are named without prefix (`Source`, `Zine`, `Variant`, `TagInfo`, `ImposeOut`, ...). They never collide with v1 names (tested).

## S2.1 Tag registry

Table `tags(id, name UNIQUE COLLATE NOCASE, color, created_at)` plus `tag_trash` (deleted tags and the items they were on). Items (sources, collections, databases, texts, projects) keep their `tags` JSON arrays unchanged; every write canonicalises tag names through the registry (display case of the first spelling wins, `"SEA"` and `"sea"` are one tag) and registers unseen names. The schema migration backfills the registry from every existing item (including trashed ones).

Tag names: 1-40 characters after collapsing whitespace, no `/`, no control characters (422 `invalid_tag_name`). `color` is `null` or `#RRGGBB` (stored upper-case).

* `GET /v2/tags` -> `{"tags": [{"name", "color", "created_at", "counts": {"source","collection","db","text","project"}, "total"}]}` sorted case-insensitively. Counts are of non-trashed items. Unused tags are listed with zero counts.
* `POST /v2/tags` `{name, color?}` -> 201 `{"tag": TagInfo}`; 409 `tag_exists`.
* `PATCH /v2/tags/{name}` `{name?, color?}` -> `{"tag": TagInfo, "merged": bool, "affected": [{"kind","id"}]}`. Renaming rewrites every item atomically (in one transaction, trashed items included). Renaming onto a *different* existing tag (case-insensitive) merges: items that had both end with one; the target keeps its name and colour (if the target had none, the source's colour moves over); `merged: true`. A case-only rename of the same tag is not a merge. 404 `tag_not_found`.
* `DELETE /v2/tags/{name}` -> `{"name", "color", "deleted": true, "affected": [{"kind","id"}], "affected_ids": [...]}`. The tag is removed from every item and parked in `tag_trash`.
* `POST /v2/tags/{name}/restore` -> `{"tag": TagInfo, "restored": [{"kind","id"}], "restored_ids": [...], "merged": bool}`. Re-adds the tag to the items it was removed from (skipping items that no longer exist); the most recent deletion of that name is restored; if the name exists again the tag is merged into it (`merged: true`). 404 `tag_not_in_trash`.
* Names containing characters outside the URL path rules are sent percent-encoded; `{name}` is a path parameter that may contain spaces and unicode.
* `?tag=` filters on lists (`/sources`, `/texts`, `/databases`) are case-insensitive.

## S2.5 Trash, permanent delete, search, recents

### Trash
Audit result: every library kind already deleted softly (`source, collection, db, group, text, variant, zine, project`); nothing else hard-deletes except cleanup of an empty database whose creation job was cancelled. There is no kind that needs conversion. Tags have their own trash (S2.1).

* `GET /v2/trash` -> `{"items": [{"kind","id","name","deleted_at"}]}` (unchanged).
* `POST /v2/trash/{kind}/{id}/restore` (unchanged).
* `DELETE /v2/trash/{kind}/{id}` -> `{"kind","id","purged": true}`. Permanently deletes one *trashed* item and everything it owns (a text takes its variants and their history; a database takes chunks, members, jobs and its vector/projection files; a zine takes its exports and export files; ...). Source files on disk are never touched. Errors: 404 `not_in_trash`; 404 `invalid_trash_kind`; 409 `trash_item_in_use` with `details.blockers: [{"kind","id"}]` when something still depends on it (a source or database used by a database, a collection with a database, a database with groups or a running job, a group with variants bound to it).
* `DELETE /v2/trash` -> `{"purged": [{"kind","id","name"}], "skipped": [{"kind","id","name","reason":"in_use","blockers":[...]}]}`. Purges in dependency order (variants, texts, zines, groups, databases, collections, sources, projects); anything still depended on by a non-trashed item is skipped and reported.
* Append-only/immutable triggers (variant history, group members, exports) still hold; permanent delete is the only path allowed to bypass them (a transient `purge_ctx` row inside its own transaction).

### Search
`GET /v2/search?q=&kinds=&limit=50&semantic=true`
* `kinds`: comma list of `source, collection, db, group, text, variant, zine, project, passage` (default all; unknown -> 422 `invalid_request`). `limit` 1-200.
* Matching is case-insensitive; every word of `q` must appear in the field. Fields: titles/names, authors (sources, texts), tags, descriptions, group query text, the full text of editable texts and the current text of variants (snippets). Trashed items never appear; variants of trashed texts neither.
* Response: `{"q", "total", "results": [{"kind","id","title","subtitle","matched":["title"|"author"|"tag"|"description"|"query"|"text"],"score":int,"snippet":null|{"text","match_start","match_end"},"parent":null|{"kind","id","title"}}], "passages": [...], "semantic": {...}}`. `score`: exact title 120, title prefix 100, title word 80, author/tag 60, description/query 40, body text 20. Sorted by score, then title. `snippet.text` has line breaks flattened to spaces, `match_*` index into `snippet.text`. A variant's `parent` is its text; `subtitle` is the text title.
* `passages` (when `passage` is in `kinds` and `semantic` is true): the top 5 semantic passages across the non-trashed embedded databases: `[{"db_id","db_title","chunk_id","source_id","source_title","score","page_start","page_end","model","text"}]`, best score first. `semantic` is `{"searched": bool, "databases": n, "reason": null|"disabled"|"query_length"|"no_embedded_database"|"<error code, e.g. ollama_unavailable>"}`. A model failure never fails the search.

### Recents
* `POST /v2/recents` `{kind, id}` -> `{"recent": {"kind","id","name","opened_at"}}`. `kind` is one of the trash kinds; 404 if the item is missing or trashed. Re-posting moves it to the front. The engine keeps the latest 100.
* `GET /v2/recents?limit=20&kinds=a,b` -> `{"recents": [...]}` most recent first; trashed or vanished items are skipped.
* `DELETE /v2/recents` -> `{"cleared": n}`.

## S2.5 Observe 2D stats
`POST /v2/databases/{id}/query` responses (and the cells of `/compare`) gain, always:
`score_min`, `score_max`, `score_p05`, `score_p95` (over the scores of *every* chunk in the database for this query: the query score, or the axis value for axis queries; 8 decimals) and `sources: [{"source_id","source_title","chunk_count","result_count","has_results"}]` in database order. `has_results` is true when at least one retrieved result belongs to the source (use it to grey out empty lanes). `all_scores` behaviour is unchanged.

## S2.2 Format layer (Compose and zine text share one schema)

### Shape
```json
"format": {
  "block": {"font": "serif|sans|display|mono", "size": 18, "leading": 1.5, "tracking": 0,
            "align": "left|center|right|justify", "color": "#1C1A17",
            "effects": {"preset": null, "marks": {}, "passages": {}}},
  "runs": [{"start": 0, "end": 10, "bold": false, "italic": false, "underline": false, "strike": false,
            "color": null, "highlight": null, "case": null, "size_step": 0, "font": null}]
}
```
* `GET /v2/variants/{id}` and every change response return `variant.format` in this full shape (defaults filled in). Internally the format is stored sparse; the defaults above are the engine's (`size` in px, `leading` a multiplier, `tracking` in em).
* Offsets are Unicode code points into `variant.current_text`. Runs are sorted, disjoint, non-empty, inside the text; adjacent runs with identical attributes are merged; a run with no attribute set does not exist.
* Limits: `block.size` 4-400, `leading` 0.8-4, `tracking` -0.2-2, `size_step` an integer -3..6 (factor table: -3 0.6, -2 0.7, -1 0.85, 0 1, 1 1.25, 2 1.6, 3 2, 4 2.5, 5 3.2, 6 4), at most 2000 runs. `effects.preset` is null or a name of up to 40 characters; `effects.marks` and `effects.passages` are free-form objects (max 4000 characters each).
* **Colours** (`block.color`, run `color`/`highlight`) are `"#RRGGBB"` (or `#RGB`, stored as `#RRGGBB` upper-case) **or** `{"ink": "<riso ink id>", "tint": 0-100}`.

### Endpoints
* `POST /v2/variants/{id}/format` `{expected_revision | revision, block?, runs_set?, runs_clear?}` -> the standard change response `{"variant", "revision", "change"}` with `change.kind = "format"` (`before`/`after` are JSON strings of the sparse format). One undoable history entry.
  * `block`: partial; a key set to `null` removes the override (back to the default); `effects` merges key by key.
  * `runs_set`: `[{"start","end", <attrs>}]` sets attributes over the range, keeping other attributes of overlapped runs; an attribute set to `false`, `null` or `0` (`size_step`) removes it over the range.
  * `runs_clear`: `[{"start","end","attrs"?: ["bold","color",...]}]` removes the listed attributes, or all formatting when `attrs` is omitted.
  * Errors: 422 `invalid_format` (`details.field`), 422 `no_change` (nothing would change), 422 `invalid_request` (no operation, or unknown field), 409 `stale_revision`.
* `POST /v2/variants/{id}/revert` `{expected_revision | revision}` -> change response with `change.kind = "revert_all"`. One undoable change that returns text, page breaks, formatting and POS overrides to the variant's original (`base_text`, which for a child variant is the parent's text at creation, including the parent's formatting) and clears marks. 422 `no_change` when nothing differs.
* Child variants inherit the parent's current format as their base format.

### Remapping and history
`format`, `revert_all`, `pos_override` join the change kinds (`swap, cycle, revert, manual, page_break, undo`). They appear in `GET /variants/{id}/changes` (with `undone`), count in `change_count`, bump `revision`, and are undone by `POST /undo` (which restores the exact earlier format). Whenever text changes (swap, cycle, revert, manual edit, undo of those), runs are remapped:
* a run that covers the whole replaced span (`start <= span.start` and `end >= span.end`; for a pure insertion, strictly inside the run) stretches or shrinks with it, so a bold word swapped for another stays bold;
* runs before the span stay, runs after it shift;
* a run partly inside the span keeps the part outside it; runs wholly inside the span are dropped; the replacement is plain unless a covering run extends over it.
`variant.format` is checked against the replay of the log on every read (500 `variant_log_inconsistent` if they ever differ).

## S2.5 POS overrides ("Treat as ...")
`PUT /v2/variants/{id}/pos-overrides` `{token_start, pos, expected_revision?}` where `pos` is one of `ADJ ADP ADV AUX CCONJ DET INTJ NOUN NUM PART PRON PROPN SCONJ VERB` or `null` to clear. `token_start` is the `char_start` of a word token. Returns the standard change response (`change.kind = "pos_override"`, `char_start/char_end` = the word, `before`/`after` = previous/new override or `""`). Effects: `variant.pos_overrides = [{"start","end","pos"}]`; `tokens` (in `GET /variants/{id}` and `POST /variants/{id}/tag`) carry the overridden `pos` plus `pos_override: true` and `auto_pos` (the tagger's value); `cycle` uses the overridden POS for candidates. Overrides shift with later edits and are dropped when an edit overlaps the word. Errors: 422 `not_a_word`, 422 `span_overlaps_change` (a swapped word keeps the POS it was swapped as), 422 `no_change` (same as the current effective POS), 422 `invalid_request`.

## S2.3 Zine model v2 (freeform), `speculate-zine-v2`

### Versions and compatibility
`zine.version` is `2` (freeform frames, laid out and printed by the Electron app's Chromium). Template (version 1) zines and their reportlab renderer are **retired (S9c)**.
* `POST /v2/zines` creates version 2 by default. `version: 2` is accepted; `version: 1` is 422 `invalid_request` (`details.field = "version"`, message "Template (version 1) zines are retired..."); any other value is 422 too. The version of an existing zine never changes through `PATCH`. Zine responses carry `version`, `riso` and `template_version` (always `speculate-zine-v2`).
* Schema version 6 converts every existing v1 zine to v2 using the old house slot geometry; the original pages are kept in the row (`pages_v1`). Restoring an older backup runs the same migration (restore reopens the database through the normal migration path). A row that is *still* version 1 (the migration could not read it) is converted again, in place, the first time it is read (`GET /zines`, `GET /zines/{id}`, ...), without a revision bump; if that also fails it is shown as `version: 1` with `pages: []` and `references: []`, and `PATCH`, `POST .../pages` and `POST .../impose` answer 409 `zine_model_v1`. It can still be listed and deleted. `POST /v2/zines/{id}/upgrade` `{expected_revision}` remains as the explicit one-zine conversion (409 `zine_already_v2`, 409 `zine_model_v1` if it cannot convert).
* `POST /zines/{id}/preview` and `POST /zines/{id}/export` no longer exist (404/405). Use `POST /zines/{id}/impose`.

### Page and frame shapes (version 2)
`zine.pages` is an ordered array (count rules unchanged: mini8 = 8, two_sheet16 = 16, reader = 1-64; 422 `invalid_zine_pages`):
```json
{"id": "pg_...", "origin": "text_image|cover|...|null",
 "background": {"color": null, "asset_id": null, "fit": "cover|contain"},
 "guides": {"x": [0.5], "y": []},
 "frames": [{"id": "...", "type": "text|composition|context|image|shape",
             "box": {"x": 0.08, "y": 0.1, "w": 0.84, "h": 0.4}, "rotation": 0, "z": 0,
             "locked": false, "hidden": false, "opacity": 1, "name": "", "group": null, "...type fields..."}]}
```
* `box` is a fraction of the page trim, origin top-left. The same layout prints at any finished size. `rotation` -180..180 degrees. `opacity` 0-1. `name` up to 100 characters. `group` is `null` or a group id string (1-64 characters). Page `id`s and frame `id`s (1-64 characters) are unique (frame ids per page); the server assigns ids when they are missing. `z` is **renormalised by the server** to `0..n-1` in ascending `(z, original order)` on every save. `origin` records the layout the page came from. `guides` are sorted, de-duplicated positions (up to 50 per axis, each -0.5..1.5).
* Validation: each box at least 3% of the page in each dimension (a `line` shape: its long side at least 3%, the short side may be 0); a box may bleed at most 5% past the trim (`x`/`y` >= -0.05, `x+w`/`y+h` <= 1.05); at most 40 frames per page. Violations: 422 `invalid_zine_page` with `details {page_index, page_number, frame_index, frame_id, field, ...}`.
* **Text sizes** in frames (`size`, `min_size`, `max_size`) are in `u` = 1% of the page width (`font-size: size * 1cqw`), range 0.5-80. House defaults: body 3.4, cover title 8.6, subtitle 4.0.
* **Auto-fit is computed by the frontend only.** The engine never measures text. The client stores the resolved `size`, and `overflow: bool` for warnings.
* Frame types (all fields optional on input unless noted; defaults shown are what the server stores):
  * `text`: `delta {"text": str (<= 20000 chars), "runs": [...]}` (runs use the format-layer schema above, colours may be ink colours), `fit "auto"|"fixed"` (auto), `size` 3.4, `min_size` null, `max_size` null, `valign "top"|"middle"|"bottom"`, `padding` 0-30 (u), `columns` 1|2, `fill`, `stroke` (colours or null), `stroke_w` 0-20 (u), `radius` 0-50 (u), `block` (partial block format), `overflow` false, `effects` ({preset, marks, passages}).
  * `composition`: `variant_id` (null = placeholder), `revision` (pinned; defaults to the variant's current revision), `page` (text page index), `show_marks`, `show_title`, `replaced_words` (booleans) plus the text options and `effects`. Errors: 422 `variant_not_found`, 422 `zine_reference_deleted`.
  * `context`: `group_id` (null = placeholder), `members` (`"all"` or chunk ids), `limit` (1-200 or null), `show_scores`, `show_pages`, `show_source`, `show_credits`, optional `variant_id`/`revision` (to style passages from a variant) plus the text options. Errors: 422 `group_not_found`.
  * `image`: `asset_id` (64-hex asset id or null), `fit "cover"|"contain"|"crop"`, `crop {x,y,w,h}` (fractions of the picture; required when `fit` is `crop`), `focal {x,y}` (0-1), `radius`, `stroke`, `stroke_w`, `filter "none"|"mono"|"riso:<ink>"|"duotone:<ink>,<ink>"`. Errors: 422 `asset_not_found`.
  * `shape`: `kind "rect"|"ellipse"|"line"`, `fill`, `stroke`, `stroke_w` (a line needs a stroke).
* `zine.references` for version 2: `[{"kind":"variant","id","revision","page_index","frame_id","latest_revision","trashed","missing"}, {"kind":"group","id","page_index","frame_id","trashed"}, {"kind":"asset","id","page_index","frame_id"?,"missing"}]` (background assets have no `frame_id`).

### Layouts
* `GET /v2/zines/layouts?width_mm=105&height_mm=148` -> `{"model":"speculate-zine-v2","page":{"w_mm","h_mm"},"layouts":[{"id","description","frames":[...],"params":[...]}]}` where `frames` are the layout's frames (boxes already computed for that aspect). Layout ids: `blank`, `cover` (params `title, subtitle, asset_id`), `text`, `text_image` (`asset_id`), `image_full` (`asset_id`), `composition` (`variant_id, revision, page`), `context` (`group_id, variant_id, revision`). 422 for sizes outside 20-2000 mm.
* `POST /v2/zines/{id}/pages` `{expected_revision, layout, index?, replace?, params?}` -> `{"zine"}`. Expands the layout into frames for this zine's finished page size and records `origin`. Reader zines insert at `index` (default: append). mini8/two_sheet16 have a fixed page count, so they *replace* the page at `index` (required; the replaced page keeps its background); `replace:false` there is 422 `zine_page_count_fixed`. 409 `stale_revision`, 422 `invalid_request` (bad layout/index).
* The house slot geometry (margins 8/8/9/10 u, content area, the `text_image` stacking with 2.5 u gaps and a 0.46 image share, the cover's half-height picture) is what the layouts and the migration use; tests compare the migrated boxes with the old renderer's slots.

### `PATCH /v2/zines/{id}` for version 2
Body: `expected_revision` plus any of `title, description, format, page_size, custom_mm, theme, pages, riso`. `pages` is the full v2 array. `version`, `background` and `guides` are rejected at zine level (422) - they live in pages. The response is `{"zine": ...}`, plus `zine.riso_report` when the request turned riso on or changed its inks (see S2.4b).

### Image derivatives
`GET /v2/zines/assets/{asset_id}` (`asset_id` = the sha256 returned by `POST /zines/{id}/assets`) -> image bytes.
* No parameters: the original file (`X-Derivative: none`).
* `filter=mono` -> greyscale PNG. `filter=riso:<ink>` -> RGBA PNG: the ink's colour with alpha = ink density (1 - luminance), so it multiplies onto any paper. `filter=duotone:<a>,<b>` -> RGB PNG: shadows in ink `a`, highlights in ink `b`.
* `separate=<ink>` -> a greyscale density layer for one ink (black = full ink): `mode=halftone` (default; binary angled dot screen, `cell` 3-64 px default 8; the screen angle follows the ink's position in `inks=a,b,c`: 45, 15, 75 degrees, so overprinted inks do not form moire; coverage tracks density within a few percent), `mode=duotone` (needs `inks=<shadow ink>,<highlight ink>`; `separate` is one of them; the two layers sum to full white: shadows carry `1 - luminance`, highlights `luminance`), `mode=mono` (continuous tone, density `1 - luminance`).
* `max_edge` 64-4000 (default 3000) downsizes large pictures first. Alpha is flattened onto white.
* Derivatives are cached in `assets/derived/<sha256>-<hash of parameters>.png`; `X-Derivative` is `created` or `cached`. Output is deterministic. Errors: 404 `asset_not_found`, 422 `invalid_request` / `invalid_riso`.

## S2.4 Imposition from Chromium PDFs

`POST /v2/zines/{id}/impose` -> 201
```json
{"pages_pdf_path": "C:\\...\\run\\pages.pdf", "format": "mini8", "paper": "A4", "finished": {"w_mm": 74, "h_mm": 105},
 "marks": true, "output_path": null, "output_dir": null, "overwrite": false,
 "separations": null, "per_ink_files": false}
```
* `pages_pdf_path`: a PDF with **one page per zine page**, printed by Chromium at the finished size. It must be inside the engine's run directory (`SPECULATE_RUN_DIR`, set by the launcher) or `<data root>/inbox`; the path is resolved (symlinks followed) and refused outside (403 `pdf_path_outside_run_dir`). 404 `pdf_not_found`; 422 `pdf_unreadable` / `pdf_encrypted` / `pdf_page_count_mismatch {expected, got}` / `pdf_page_size_mismatch {page_index, page_number, got_mm, expected_mm}`.
* `format` is optional and must equal the zine's (422 `zine_format_mismatch`). `paper` (`A4|Letter|A3|Tabloid|{w_mm,h_mm}`) defaults to the zine's `page_size`; errors `invalid_paper`, `paper_too_small`. `finished` overrides the expected PDF page size (default: the panel size on that paper for imposed formats; the reader size for reader). On a sheet, an aspect error up to 3% is absorbed by scaling each page uniformly into its panel; more is refused.
* mini8 / two_sheet16: each page is placed on its panel with `impose.py`'s geometry (rotated 180 degrees where the fold needs it) as a vector form XObject clipped to the page (text stays text, no rasterising, bleed cannot spill into the neighbour). When `marks` is true (default) a reportlab overlay adds crop marks, fold ticks, dashed fold lines, the solid cut with scissors and the instruction strip, unchanged from the old export. Sheet specs and the fold simulation are unchanged (`impose.simulate_booklet`).
* reader: no imposition. The engine validates page count and size (within 1.5 mm), stamps the metadata (`Title` = zine title, `Author` = "Speculate", `Creator`, `Subject`) and writes the file. `paper` is rejected (422).
* Output: by default `exports/<zine>/<export id>/<slug>-imposed-<paper>.pdf` (or `-reader`); `output_path` (absolute `.pdf` in an existing folder) writes there instead; `output_dir` picks the folder for multi-file results; existing files are refused (409 `output_exists`) unless `overwrite: true`. Writes are atomic.
* Response: `{"export": ZineExport, "exports": [ZineExport], "format", "pages", "sheets", "plates", "output_pages", "marks"}`. Each file is recorded as a `zine_export` (kind `imposed`, or `reader`), listed by `GET /zines/{id}/exports`. Output is synchronous (no job).

## S2.4b Riso mode

### Catalogue
`GET /v2/zines/riso-inks` -> `{"inks": [{"id","name","hex","approx": true}], "max_inks": 3, "default_paper": "#F7F3EA"}`. 22 inks (`black, burgundy, blue, green, medium_blue, bright_red, federal_blue, purple, teal, flat_gold, hunter_green, red, brown, yellow, marine_red, orange, fluorescent_pink, light_gray, sunflower, aqua, fluorescent_orange, mint`). The hexes are screen approximations of published swatches; `approx` is always true.

### Settings
`zine.riso = {"enabled": bool, "inks": ["fluorescent_pink","blue"], "paper": "#F7F3EA"}` (version 2 zines; `POST /zines` and `PATCH /zines/{id}` accept `riso`, a partial object is merged). 1-3 distinct catalogue inks when enabled; 422 `invalid_riso` otherwise.

### Colour rule
When `riso.enabled`, every colour in the zine must be `{"ink", "tint"}` (tint 0-100) with an ink in `riso.inks`: frame `fill`/`stroke`, `block.color`, text-run `color`/`highlight`, shape colours, image `stroke`, `background.color`, and colour-named keys (`color, fill, stroke, highlight, background, bg`) inside `effects`/`block.effects`; image `filter` inks must be in the set too. Violations: 422 `riso_free_colour` (hex used; `details.color`) or 422 `riso_ink_not_in_set` (`details.ink`, `details.inks`), both with `page_index`, `frame_id`, `field`. With riso off, hex and ink colours are both accepted.

### Turning riso on
`PATCH` with `riso.enabled: true` (or a changed `inks`/`paper` while enabled) first converts the stored (or submitted) `pages`: each hex colour becomes the nearest `{ink, tint}` (minimum RGB distance of the ink at that tint over the paper colour; tints in steps of 5), inks outside the new set are mapped through their catalogue colour, and image filters are mapped to in-set inks. The response zine carries `riso_report`: `{"changed": [{"page_index","frame_index"?,"frame_id"?,"path","from","to"}], "changed_count", "colour_count", "inks", "paper"}` (`path` examples: `fill`, `delta.runs[0].color`, `block.color`, `effects.marks.fill`, `background.color`, `filter`). Colours already inside the set are left alone. Turning riso off converts nothing.

### Separations in imposition
`POST /zines/{id}/impose` with `separations: [{"ink","pages_pdf_path"}]` (instead of `pages_pdf_path`) requires riso mode (422 `riso_not_enabled`) and exactly one entry per zine ink (422 `riso_separations_mismatch {expected, got}`); each PDF is the greyscale plate for that ink with the zine's page count and size. The engine imposes every plate with identical sheet geometry and cut/fold marks, adds registration crosses in the four sheet corners (same positions on every plate, always full black) and a slug line above the top trim: `<title> · <ink name> · plate i of n · sheet s of t · N pages`. All overlay content is pure grey. Output is **one PDF ordered sheet by sheet and, within a sheet, ink by ink in the zine's ink order** (`output_pages = sheets * inks`), or with `per_ink_files: true` one PDF per ink (`<slug>-imposed-<ink>-<paper>.pdf`, pages in sheet order; give `output_dir` for the folder). `ZineExport.paper` is `"<paper> · separations"` or `"<paper> · <ink>"`. For the reader format, separations produce one stamped file per ink (no sheets).

# S9b additions (release hardening)

## S9b.1 Data folder, backup and restore (`/v2/data`)
Settings -> Data is built on these. All three work on the **data root** (`%LOCALAPPDATA%\Speculate\data-v2`, or `SPECULATE_DATA_ROOT`).

* `GET /v2/data` -> `{"path", "exists", "schema_version", "latest_schema_version", "size_bytes", "file_count", "backup_version"}`. `path` is the resolved data root the engine is using now (the client shows it and can reveal it in Explorer).
* `POST /v2/data/backup` `{"path": "C:\...\name.zip", "overwrite": false}` -> `{"path", "size_bytes", "file_count", "schema_version", "created_at"}`. `path` is absolute, ends in `.zip`, lies outside the data root and in an existing folder (400 `invalid_path`, `backup_inside_data`, `backup_folder_missing`); an existing file is refused unless `overwrite` is true (409 `backup_exists`; the desktop app has already asked the user in its save dialog). The archive is written to a temporary name and renamed when complete.
  * Archive layout: `manifest.json` plus `data/<relative path>` for every file of the data root. The database is captured with SQLite's online backup API, so a backup taken while the app is in use is consistent. Skipped: the writer lock, `-wal`/`-shm` sidecars and the import `inbox/`. `exports/` and `trash/` **are** included.
  * Manifest: `{"format": "speculate-backup", "backup_version": 1, "schema_version": n, "created_at", "source", "file_count", "total_bytes", "note", "files": [{"path","size","sha256"}]}`.
  * **Not in a backup:** source texts. They are referenced in place by absolute path and hash, so restoring on another machine leaves them `missing` until they are relinked.
* `POST /v2/data/restore` `{"path", "confirm": true}` or `{"path", "dry_run": true}` -> `{"backup_path", "backup_version", "schema_version", "created_at", "file_count", "total_bytes", "needs_migration", "restored", "previous_path"?, "path"?}`.
  * `dry_run` validates the manifest only and changes nothing (the app uses it to fill its confirmation dialog). Without `confirm: true` the call is refused (400 `restore_not_confirmed`).
  * Validation happens **before anything is touched**: it must be a zip with a manifest of format `speculate-backup` (422 `backup_invalid`); a newer `backup_version` (409 `backup_newer_format`) or a `schema_version` newer than this engine, in the manifest **or in the database itself** (409 `backup_newer_schema`), is refused; every member is extracted into a staging folder next to the data root, checked against its size and sha256 and against path traversal, links and unlisted files (422 `backup_corrupt` / `backup_invalid`); the staged database must pass `PRAGMA integrity_check`. A missing file is 404 `backup_not_found`.
  * Then the writers stop (409 `restore_busy` if an embedding or export job is still running), the live folder is renamed to `<name>.before-restore-<yyyymmdd-hhmmss>` (**kept**, reported as `previous_path`), the staged folder is renamed into place and a new service opens it (an older backup is migrated forward as usual). If anything fails after the live folder was moved, it is renamed back and the engine reopens it. Requests that arrive during the swap wait for the new service.
  * The old folder is never deleted by the app. Removing `*.before-restore-*` folders is the user's decision.

## S9b.2 Licence notices (`/v2/notices`)
`GET /v2/notices` -> `{"available": bool, "product", "build_id", "generated_at", "components": [{"name","version","license","ecosystem","url","text_id"|null}]}` and `GET /v2/notices/{text_id}` -> `{"id","text"}` (404 `notice_not_found`). The packaged build carries `resources/notices.json` (format: `packaging/windows/generate_notices.py`); the engine finds it at `<install>/resources/notices.json` relative to `engine/wisp-engine.exe`, or at `SPECULATE_NOTICES_FILE`. In a source run there is no file and `available` is false (the app then shows its built-in list). The renderer cannot read the resources folder, which is why the engine serves it; no extra IPC is needed.

## Schema versions
`speculate.sqlite` schema version 6 (migrations are forward-only; the engine refuses newer databases). 3: tag registry. 4: recents, purge context, variant format columns, `variant_change` kinds `format`/`revert_all`/`pos_override`. 5: `zine.version`, `zine.riso`, `zine.pages_v1`. 6: data migration of v1 zines to v2.

## Deviations and notes for the clients
* `revision` is accepted as an alias of `expected_revision` on `format`, `revert` and `pos-overrides` (the release plan names it `revision`); other endpoints keep `expected_revision`.
* `POST /zines` defaults to version 2 (S9c); `version: 1` is refused. The Electron client may omit `version`.
* `SPECULATE_RUN_DIR` must be exported by the launcher (`runtime_entry`) for the run directory to be accepted by `/impose`; `<data root>/inbox` always works.
* Text frame sizes are in `u` (1% of page width), not points.

## S9c additions

### Reading a variant at a past revision
`GET /v2/variants/{variant_id}?revision=N` (`tokens` still optional) returns the same `{"variant": ...}` shape as the plain GET, with `current_text`, `page_breaks`, `pages`, `marks`, `can_undo`, `format`, `pos_overrides`, `tokens` and `revision` exactly as they were immediately after revision N was applied (0 = the base text). Zine frames that pin `{variant_id, revision}` use this to render the poem as it was. The history is replayed through the same machinery as the current state (undo changes are revisions like any other, so an undo at revision k is honoured in every N >= k). Fields that are not part of the replayed history are those of the variant now: `id, text_id, parent_variant_id, name, group_id, mark_theme, passage_theme, created_at, updated_at, deleted_at, change_count, group_name`. Note `group_id` is the current binding even for a revision before the first swap.
* `revision` omitted: unchanged behaviour. `revision == current revision`: identical to the plain GET.
* 422 `invalid_request` with `details.field = "revision"` when it is not a non-negative integer (`x`, `-1`, `1.5`, empty); 404 `revision_not_found` (`details.current_revision`) when N is greater than the variant's current revision; 404 `variant_not_found` as for the plain GET (a trashed variant is not found with or without `revision`).
* Not cached: each request replays the change prefix.

### Observe filters (Observe update, phase C)

**`GET /v2/databases/{id}/facets`** → `{db_id, source_count, passage_count, sources:[{id,title,authors,tags,metadata,chunk_count}], fields:[{key,label,kind,multi,set_count,values:[{value,label,role,sources,passages,source_ids}]}]}`. 404 `database_not_found`.

* Read from the **live** source rows (title, authors, tags, metadata as they are now), never from the per-passage `source_snapshot`: fixing a typo in a source's metadata does not need re-embedding. Result cards keep showing the snapshot title, frozen at embedding time. Sources in the trash or deleted are left out; a passage whose source is in the trash still matches an unfiltered query.
* One field per metadata key used by at least one source (`key` = `meta:<key>`), plus `authors` and `tags` (`multi: true`: a source can carry several values and counts once for each). A field no source has a value for is left out.
* `kind`: `year` when every value is an integer from 1000 to 2100 (values are decades: `value "1970"`, `label "1970s"`); `numeric` when every value parses as a number (at most 10 distinct values are listed as they are, else 8 equal-width bins); otherwise `categorical`: values by number of sources, spellings that differ only in case or spacing are one value, and more than 12 values become the top 11 plus an `other` value. Sources with no value are the `missing` value ("Not set"). `role` is `value`, `other` or `missing`; `passages` counts the chunks of the value's sources.

**`only_sources: [source_id]`** (query, Compare cell, group): only passages of these sources are candidates. It applies before top N, per source and Spread out (MMR), and before the anchor pool of axis and outlier queries. `[]` matches nothing (an empty result, not an error); `null` or absent is no filter. An id that is not in the database is 422 `unknown_source` with `details.source_ids`. The score range fields (`score_min` ... `score_p95`, `all_scores`) still describe every passage.

**`must_contain: {text, mode?}`** (same places): `mode` is `word` (default: every word of `text` appears as a whole word, in any order) or `phrase` (the words appear one after the other). Case-insensitive; a word boundary is checked only where the word starts or ends with a letter or digit (`don't` and `C++` work); curly apostrophes equal straight ones; runs of whitespace equal one space. `text` is 1–200 characters, else 422 `invalid_must_contain`. No match is an empty result. The lowercased passage text is kept with the in-memory index (about 20 ms for 20,000 passages). A group saved with filters records them in its `query_text` (` · in 3 sources · containing "sea"`).
