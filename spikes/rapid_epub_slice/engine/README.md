# Wisp rapid EPUB engine

This is a development-only, local backend for the bounded EPUB vertical slice. It
does not package Python, Ollama, models, books, extracted text, vectors, or caches.

The engine reads EPUB members in memory, follows the package spine, presents an
explainable story-section guess for review, embeds only the sections the user
selects, performs exact cosine ranking per book or across a selected group, and derives POS candidates only
from the returned passages. It never bypasses DRM.

## Run locally

From this directory, with Python 3.11 or newer, Ollama, `nomic-embed-text:latest`,
and `en_core_web_sm` available:

```powershell
python -m pip install -e ".[test]"
python -m spacy download en_core_web_sm
python -m wisp_slice
```

The service listens only on `127.0.0.1:8765` and disables access logging. The
local data directory defaults to `%LOCALAPPDATA%\Wisp\rapid-epub-slice`. Override it with
`WISP_RAPID_SLICE_DATA_DIR` when developing or testing. Never point that variable
at a tracked repository directory.

This directory is not disposable: it holds indexed books, `library/Books` source
copies, `library.sqlite3`, `workspace.sqlite3`, and publication definitions and
artifacts. These may contain user projects, sessions, poem revisions, bibliographic
metadata, unfinished EPUB-review paths, and saved retrieved-passage snapshots. Deleting it
permanently removes that local slice work. Back it up before manual removal; this
development slice does not provide a production backup or migration guarantee.

This unauthenticated fixed-port API is strictly dev-only: never expose it beyond
loopback or reuse it as the production service architecture.

## API sequence

1. `POST /v1/books/inspect` with `{"path":"..."}`. Review `sections` and their
   `selected_by_default`, `confidence`, and `reasons` values.
2. `POST /v1/books/index` with the same path, the returned `inspection_id` as
   `expected_inspection_id`, and the explicitly accepted `selected_section_ids`.
   Add `sentences_per_chunk` from 0 through 50. Zero, the default, preserves exact
   source paragraphs; a positive value creates consecutive sentence windows only
   within each parent paragraph. The engine rejects the request if the EPUB changed
   after review. Changing chunking creates a distinct cached index identity.
3. `POST /v1/probes/run` with one or more returned `book_id` values, a `probe`,
   and `top_k` from 1 through 50. `retrieval_mode: "per_book"` is the default:
   five means five chunks from each book. With `retrieval_mode: "combined"`,
   five means five total across all selected books. The modes are explicitly
   different experiments. This slice accepts up to 32 index IDs per request.
   Optional `embedding_id` verifies a saved collection and its exact membership
   before querying; incompatible model spaces are always rejected.
4. `POST /v1/poems/tag` with the complete poem `text` and `occurrences`, an array
   of `{occurrence, start, end}` objects. IDs start at zero and are sequential;
   spans are ordered, nonoverlapping, end-exclusive Unicode codepoint offsets
   into the original poem (not UTF-8 byte or UTF-16 offsets). Limits are 100,000
   codepoints and 20,000 occurrences. The response contains `model` and
   `occurrences: [{occurrence, start, end, pos, tag, lemma, morph}]` without
   echoing poem text. `morph` is a dictionary of Universal Dependencies features.

Poem tagging analyzes the complete poem with the same local English spaCy model.
Compound/contraction spans use the grammatical root of the expanded spaCy span;
unclassified words receive `X`. This operation does not use embeddings, book
indexes, or persistence. Godot retains that contextual analysis for direct same-POS
cycling until the user edits, retransmits, or explicitly corrects an occurrence's
POS. Candidate extraction supplies `ADJ`, `ADP`, `ADV`, `AUX`, `CCONJ`, `DET`,
`INTJ`, `NOUN`, `NUM`, `PART`, `PRON`, `PROPN`, `SCONJ`, and `VERB`; punctuation,
symbols, and whitespace are omitted. Each flattened candidate is an exact
source-observed surface form with `lemma`, `pos`, `morphology`, `morph`, an explicit
family descriptor, count, and occurrence provenance. No fabricated inflection is
reported as source evidence.

The tagging API preserves the exact string supplied by its caller. The companion
Godot `TextEdit` canonicalizes CRLF to LF on assignment or paste, so the bounded
client sends and saves canonical LF line endings even though backend and pure-model
tests also cover exact CRLF input. That UI boundary does not alter the production
lossless-text requirement.

Successful indexing returns paragraph, embedding-chunk, sentence, and word counts.
Probe matches include their chunk and parent paragraph identity, exact parent-relative
character and sentence ranges, word/sentence counts, rank, score, and source
section. Book summaries retain the same chunking and count metadata; older caches
without those count fields receive deterministic derived counts when reopened.

The bounded workspace API adds `GET /v1/workspace`, book-library listing/detail,
project creation/list/detail, session creation/list/detail and append-only snapshots,
and poem creation/list/detail plus append-only revisions. Python is the only SQLite
writer. These endpoints demonstrate local resume behavior for the slice; they are
not the authenticated, migration-hardened production service contract.

Legacy `/v1/books/inspect` responses never return the local source path. Managed
library source cards and their reveal/inspection endpoints deliberately return the
engine-owned path to the local UI, so it can reveal the actual file in the computer's
file browser. They do not accept an arbitrary output path. Probe responses do return
passage text to the local UI by design. Saved session payloads may retain source
paths needed to resume unfinished review and exact retrieved-passage snapshots in
the external local SQLite store. Request bodies, paths, and passages are not written
to service access logs or Git.

## Connected management library

The four user-facing spaces are Book Texts/Embeddings, Poems, Groups, and Zines.
Projects and sessions remain compatible organization records underneath these
spaces; creating a standalone poem does not require manually creating either.

Private storage is additive:

| Location under the private data root | Meaning |
| --- | --- |
| `library/Books/` | Exact source copies made by explicit Add Book; direct files placed here can also be refreshed into cards. |
| `library.sqlite3` | Source metadata, metadata-driven group definitions, append-only library revisions, and immutable saved-embedding manifests. |
| `books/book-…/` | Existing per-book working artifacts: metadata, exact chunks, and normalized NumPy vectors. |
| `workspace.sqlite3` | Projects, sessions, exact poem revisions, authors/custom metadata, variant lineage, and embedding provenance snapshots. |
| `publications/` | Saved publication definitions and immutable, verified rendered outputs. |
| `Trash/Sources/` | Recoverable managed source copies moved only by explicit deletion. Other trashed objects retain their immutable artifacts in place. |

`library/Books` has a separate parent because the legacy vector cache is named
`books`; on Windows `Books` and `books` at the same level would collide. No legacy
directory is moved or deleted. The new library database has its own version gate
and immutable revision records; it does not rewrite the old workspace or vector
artifacts. Older workspace snapshots/hashes remain valid after the additive poem
catalog migration. Older binaries cannot understand new catalog fields: retain a
backup and use a compatible engine, rather than treating binary rollback as a
guarantee that new work can be edited by the old version.

Recoverable deletion uses library schema 2 and workspace schema 3, each with
coherent pre-upgrade backups. `trash_items` stores mutable lifecycle generations
separately from immutable evidence. Active lists/counts filter tombstones before
limits. Deleting a saved lens never deletes shared matrices; poems/zines retain
their exact histories. No permanent purge is exposed.

Deletion API (all identifier-based; no caller-selected filesystem destinations):

- `GET /v1/trash` returns recoverable entries from both catalogs.
- `POST /v1/trash/{kind}/{id}/preview` returns target, reference counts and both revisions.
- `POST /v1/trash/{kind}/{id}` requires strict integer `expected_revision` and `expected_trash_revision`.
- `POST /v1/trash/{kind}/{id}/restore` requires `expected_trash_revision`.

Kinds are `source`, `embedding`, `poem`, `zine`, `group`. A successful HTTP response
can describe a recoverable `needs_attention` source-move state; only `restored`
means restoration completed. The source journal is reconciled on library/Trash
requests, never while importing this Python module. Historical lookups preserve
snapshot hashes; returned `trashed`/`trash_revision` flags are a live envelope.

Book titles/authors come from EPUB bibliographic metadata initially, never from
the filename. The player can correct them independently and add, edit, or remove
arbitrary custom JSON metadata fields. Fields can contain multiple values or
source/uncertainty assertions; no identity category is inferred. Fields are bounded
to 128 top-level keys, 128 characters per key, and 256 KiB total. Updates replace
the submitted metadata object, so omission removes a field while preserving old
revision history. Optimistic `expected_revision` checks reject stale edits with
HTTP 409.

Sources are identified by their content fingerprint. Renaming a file retains its
metadata; different replacement bytes produce a new card and leave the historical
source visibly changed/missing. Byte-identical duplicate files share one logical
source card. Refresh lists supported EPUBs and unsupported/invalid files without
pretending unsupported formats can be embedded. The bounded folder scan handles
up to 500 direct files, does not recurse, and does not follow symlinks. Add Book
copies only explicitly selected EPUBs; originals are never moved or overwritten.
The original story-section review still precedes every embedding operation.

Working indexes are **not** automatically promoted to saved embeddings. Explicit
Save Embeddings creates a named immutable logical vector database: a manifest
pinning the exact per-book matrices, file checksums, model identity, chunk settings,
member metadata snapshots, and optional group definition snapshot. It does not
install ChromaDB, mix vector spaces, or duplicate every matrix. Changing the chunk
size creates a distinct index; a group collection requires the same chunk setting
and compatible model for every member. Old working indexes are retained as
recoverable cache data, with no automatic deletion or claim that every cache row is
a player-saved collection. Coverage/load checks verify saved artifact checksums;
missing or changed files never count as valid saved coverage. Deleting files by
hand can break saved collections and poem reproducibility: do not clear this root
as routine cache maintenance.

A poem can retain words from more than one historical model or chunk configuration.
Saving its unsaved embedding dependencies therefore partitions them into compatible
named collections, not one invalid mixed database. Every dependency is preflighted
before any manifest is written, and all resulting manifests commit in one SQLite
transaction. The poem remains its own immutable snapshot with explicit references
to these collections; saving the vectors does not alter the poem text or lineage.

Groups resolve current metadata, with `entity_type: "book"` or `"poem"`, up to
32 `{field, operator, value}` filters, and `match: "all"` or `"any"`. Operators
are `equals`, `contains`, and `exists`; values can be lists, and textual matching
is case-insensitive. Fields include title/authors or custom metadata names.
Explicit `member_ids` are unioned with matching results; no filters and no IDs
means an empty group, not a silent whole-library selection. Poem groups provide
read-only galleries of current saved poems; opening one for editing is separate.
Book-group indexing checks the group revision and all members' reviewed sections
before embedding anything, then uses one chunk setting for all members. The slice
limit is 32 books per operation, not a permanent product requirement. Failure
never silently drops a member or promotes a partially successful group as saved.
Previously completed working indexes remain recoverable for retry.

Saved embedding metadata and resolved membership are frozen: later group or book
metadata changes do not retroactively redefine an old collection. The group
revision frozen at indexing must accompany saving when an origin group is present;
a changed origin requires review. `per_book` remains the retrieval default, while
`combined` is an explicit total-top-k alternative. Both preserve book/chunk/section
and candidate provenance. This is development-slice functionality, not a claim of
production durable jobs, packaged distribution, authenticated IPC, or automatic
crash recovery.

### Management endpoints

| Route | Purpose |
| --- | --- |
| `GET /v1/library`, `POST /v1/library/refresh` | Connected sources, saved embeddings, poems, groups, zines, working indexes, and managed folder. |
| `GET /v1/library/sources`, `POST /v1/library/sources` | List cards or explicitly copy a selected EPUB `{path}` into Books. |
| `GET` / `PUT /v1/library/sources/{id}` | Read/edit title, authors, custom metadata with `expected_revision`. |
| `GET /v1/library/sources/{id}/source` | Return the verified managed path for file-browser reveal. |
| `POST /v1/library/sources/{id}/inspect` | Inspect managed source sections for explicit review. |
| `GET` / `POST /v1/library/embeddings` | List named saved collections or save `{name,book_ids,group_id?,expected_group_revision?,metadata?}`. |
| `GET /v1/library/embeddings/{id}` | Verify saved collection manifests and artifacts before loading. |
| `POST /v1/library/embeddings/coverage` | Report valid saved coverage, unsaved book IDs, and invalid saved collection IDs. |
| `POST /v1/library/embeddings/save-dependencies` | Save `{name,book_ids}` in one transaction, partitioned into compatible model/chunk collections for a poem's historical dependencies. |
| `GET` / `POST /v1/library/groups`, `GET` / `PUT /v1/library/groups/{id}` | List/create/read/edit group definitions. |
| `GET /v1/library/groups/{id}/members` | Resolve current members and identify missing explicit references. |
| `POST /v1/library/groups/{id}/index` | Submit `{expected_revision,sources:[{source_id,selected_section_ids,expected_inspection_id}],sentences_per_chunk}`. |
| `POST /v1/poems` | Save an exact standalone poem; optional `variant_of:{poem_id,revision}` branches from a pinned parent. |
| `POST /v1/poems/{id}/metadata` | Append a metadata revision without rewriting older poem text, authors, or metadata. |
| `GET` / `POST /v1/zines`, `GET /v1/zines/{id}` | List/create/read definitions pinning ordered exact poem revisions and a page size. |
| `POST /v1/zines/{id}/render` | Produce reader PDF and imposed print PDF through Python. |
| `GET /v1/zines/{id}/artifacts/{kind}` | Resolve a verified engine-owned publication artifact, never an arbitrary path. |

These routes retain the same dev-only loopback and browser-Origin rejection as
the original slice. They are not permission to expose an unauthenticated API or
private book/poem payloads on a network.

### Publication templates and private manifest

New definitions pin `wisp-signal-print-v2`. Its reader and imposed PDFs retain
the pinned poem's exact black/orange editor marks, using authoritative
`poem.occurrences` word/separator data rather than source-text offsets, a text
diff or the session's possibly older model. Flag 0 uses background `#050505` and
foreground `#bfc9d8`; flag 1 uses background `#e55715` and foreground `#050505`.
Marks remain on reverted/cycled-back words when the saved flag remains set.
Empty streams and missing flags do not create inferred marks. A nonempty stream
that disagrees with the saved original/transformed text fails publication
visibly. Tab expansion maps highlights into display columns without altering
the exact snapshot. Existing no-wrap/no-shrink and unsupported-glyph guards
remain in force.

V2 adds minimal vector margin ticks, broken signal bars and registration brackets
outside poem text, keeping the existing licensed DejaVu Sans Mono font and
excluding unresolved Godot assets. Rendering dispatches on the definition's
template: `wisp-signal-print-v1` remains supported for older saved editions,
including their first render after updating. Completed exports are verified and
reused without overwriting. Create a separate edition to use v2; unknown template
identities are rejected. This change requires no database schema migration.

`manifest.json` is a private edition record containing exact poem/editor/source
snapshots, template/layout/print settings, renderer/font identities and artifact
fingerprints, plus v2 highlight colors and mapped spans. It supports provenance
inspection and integrity checks, but is not needed to read/print the PDFs, not a
backup of complete EPUBs/vector matrices and not a supported automatic-import
format. It may contain private text and local paths: do not share it with the
publication by default. The artifact API returns verified local paths only;
Godot does not open the manifest or the canonical store directly. See issue #78
and the dated ADR-0018 follow-up for this bounded template update.

## Interactive research extension

The [Research guide](../RESEARCH.md) documents model profiles, bounded analysis
jobs, all experiment/detail/neighbor/context/trail routes and figure pins. Python
owns the new private immutable `experiments/` documents and `retrievals.sqlite3`;
existing catalog schemas and cache files are preserved. New poem-only editions
remain v2, while figure editions pin `wisp-signal-research-v3`. No model is
downloaded automatically. Configured comparison models remain separate spaces.

## Test

```powershell
python -m pytest
```

Tests use invented data only. EPUB tests create synthetic archives in pytest-managed
temporary directories; workspace tests use temporary SQLite stores. No copyrighted
corpus content is part of the test suite.

For structural evidence that is safe to paste into an issue, run inspection-only
verification. It prints only source ordinals, section/paragraph/word counts,
selection flags, and numeric confidence values—never bibliographic strings,
content fingerprints, section identifiers, local paths, or paragraph text:

```powershell
python -m wisp_slice.audit "C:\path\one.epub" "C:\path\two.epub"
```

Adding `--index-defaults --sentences-per-chunk 2 --probe "your phrase" --top-k 12`
also reports only controlled model status, counts, ranks/scores, and candidate
counts. `--sentences-per-chunk` accepts 0–50 and `--top-k` accepts 1–50. Review
automatic section choices in the Godot UI before indexing real books; the CLI
option exists for controlled developer verification only.

## Speculate `/v2` (current app)

The desktop app uses the `/v2` API in `wisp_slice/v2/` (see its README and `docs/domain-spec.md`).
Run it with `python -m wisp_slice`, data in `%LOCALAPPDATA%\Speculate\data-v2` (or `SPECULATE_DATA_ROOT`). Tests: `python -m
pytest -p no:cacheprovider --basetemp <your own temp folder>`. S9b added `GET /v2/data`, `POST /v2/data/backup`,
`POST /v2/data/restore` (`v2/data.py`) and `GET /v2/notices` (`v2/notices.py`). Inter, used to draw legacy zine and riso
PDFs, lives in `wisp_slice/resources/fonts/inter/`.
