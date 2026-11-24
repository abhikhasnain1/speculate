# ADR-0022: Browse-first source exploration

Status: Proposed — implemented for private evaluation and review.

Date: 2026-10-26

## Authority and scope

I approved the updated Speculate plan for staged implementation after
the plan-only checkpoint `bd4ed16`. Product specification §8.17 and
the Speculate implementation plan define required scope. Issue #94 and stage issues
#95–97 track execution and acceptance in Wisp Delivery. This extension preserves
the earlier candidate, Godot/Python ownership, original assets and composition
behavior. The Speculate product direction does not migrate application IDs,
workspace directories or the existing Wisp package name.

## Decisions

### Source preparation

`SafeSourceReader` dispatches to the existing EPUB reader or dedicated TXT/PDF
adapters. TXT is strict UTF-8 with optional BOM and the `blank_line_v1` policy;
original bytes, separators, indentation and line endings remain retained. PDF
uses pypdf for ordinary text-bearing documents, records physical page index and
available printed label, and warns that extraction order needs review. No OCR,
encoding guessing, facsimile viewer or complex-layout reconstruction is added.

Extraction records are versioned, checksummed immutable artifacts. Paragraphs
carry extraction identity, character/UTF-8 spans and format-specific locations.
PDF offsets refer to retained extracted text, never binary PDF byte locations.
Inspection displays bounded preview text, counts and warnings before preparation.
The current preview and warnings survive session/recovery restoration; older
unprepared TXT/PDF snapshots must be reviewed again. A reader can use retained
extraction after the original external source disappears.

Current safeguards are 32 MiB TXT, 64 MiB PDF, 2,000 PDF pages, 4 MiB decoded page
content and 32 MiB total decoded PDF content. Existing extraction/paragraph
limits also apply. Unsupported files are refused explicitly, not truncated.

### Full corpus maps and original-dimensional queries

New exploration artifacts reuse verified prepared indexes. Centered PCA fits
up to 384 deterministically selected rows and transforms **every** corpus row.
The fit sample, mean, three-row basis, zero-variance padding, row IDs and exact
coordinates are retained. Fitting on a sample is disclosed separately from
display coverage. Legacy experiments retain their recorded sampled layouts.

A new map supports at most 32 compatible indexes, 50,000 passages, 4,096 model
dimensions and 256 MiB of float32 vectors, whichever limit applies first. These
are explicit refusal boundaries, not promises of interactive frame rate at the
maximum. Godot fetches all points in pages of at most 1,000, with an 8 MiB public
response ceiling; it never silently reduces the displayed corpus to 800/2,000.

Ordinary search encodes its entire input as text. Arithmetic is a distinct mode,
with at most 12 separately encoded operands and a 500-character expression.
Compatible normalized operand vectors are cached. Signed weighted sums use
float64; raw sums and normalized search vectors remain separate. A relative
near-zero threshold of `1e-7 * sum(abs(weights))` refuses undefined directions.
Cosine retrieval uses the original dimensions. Query display uses the retained
projection, without refitting corpus coordinates. Similarity is explained as
model-dependent association, not proof or logical negation.

### Jobs, project state and saved revisions

Map preparation, query preview, model readiness and export use the existing
durable worker. Readiness performs an actual embedding and verifies identity,
dimension and nonzero finite output. No model is downloaded automatically.
Interrupted work retains the existing job inspection/retry path; incomplete or
changed index artifacts cannot activate a successful map.

Three additive tables in the existing workspace database store immutable
exploration revisions, a current revision pointer and idempotent request
receipts. Existing schemas and old snapshots remain readable. Revisions are
checksummed; mutations use expected revisions and the workspace transaction
lock. Session references must belong to the project. Camera/map settings are
bounded and validated before persistence.

Saved query experiments retain the original browse-only base separately from
their parent experiment. Clearing even a chained saved search therefore saves
or exports browsing, without reviving an older query. Query previews remain
separate from explicit accepted snapshots. Save/Export capture one completed
revision; asynchronous callbacks cannot mix later edits into that capture.

Shortlist membership belongs to a project and preserves exact passage, corpus,
map, source and optional originating query identities. Repeated saves deduplicate
within a corpus; removing membership does not delete source evidence. A maximum
of 2,000 entries is disclosed. Project duplication copies history with explicit
provenance. Selecting a saved passage never automatically adopts writing words.

### Export and backup

Research export is a checksummed ZIP of row-aligned numeric NPY matrices,
JSON/JSONL metadata, projection parameters, optional operand/raw/search vectors,
results and a captured shortlist revision. Matrices are the normalized stored
embeddings used by retrieval; exports do not invent unavailable raw encoder
outputs. Every artifact is tied to a frozen experiment and model/preparation
identity. The authenticated artifact route returns the verified archive.

Research archives contain private source text and vectors and are distinct from
publication PDFs. Original input files are not included. Existing workspace
backup/restore covers the new records; choosing a backup without vectors also
omits research ZIPs that contain full vector matrices. Small frozen query and
projection evidence remains part of history.

### Editable, focused interface

The prominent Explore route opens a saved map without a query. Map, Passages,
Source and Shortlist have authored Godot scenes; compact windows use focused
tabs and secondary controls stay in menus. Search tools are optional. Selecting
a point immediately loads its exact passage, with surrounding context on demand.
The passage list provides individual access to coincident points and keyboard
navigation. Orbit, pan, zoom, focus and reset preserve stable corpus coordinates.
The full-map point layer uses one authored MultiMesh with a shader applying the
same projection/camera as CPU picking. This avoids a separate draw call per dot;
it does not reduce point coverage. Legacy chart rendering remains available.

Existing Research tools keep purpose-specific setup and source evidence.
Readable word history presents original word, replacement, source and search,
with technical records available below. Writing retains the adopted word-bank
context and distinguishes poem, session and recovery saves. Arrival includes
Resume recent work and a skippable/replayable guide. Supporting text is larger;
help describes actions and consequences. All static screens and repeated cards
remain editable in Godot. Poem editing, selection and replacement are unchanged.

## Compatibility, alternatives and rollback

A replacement frontend, separate database and query-first map were rejected:
they would discard working architecture or the confirmed browsing requirement.
Embedding PDFs as whole documents would lose passage-level reading/provenance.
Silently sampling rendered points would violate the full-corpus requirement.

Existing immutable records are not rewritten. New extraction/map/query artifacts
are additive and old experiments keep their interpretation. Keep a verified
backup before changing application versions. Returning to the previous candidate
does not make it capable of reading the new tables/artifacts; use its matching
backup in a separate folder if its preflight refuses the extended workspace.
Do not strip unknown tables to force an older executable to open new data.

## Verification and remaining acceptance

Python coverage includes strict TXT offsets/BOM/CRLF, PDF pages and refusals,
retained source reading, interrupted preparation, full map coverage, degenerate
PCA, arithmetic and near-zero input, identity changes, chained query provenance,
activation races, API jobs, immutable export capture, shortlist history, project
duplication and backup/restore. Godot harnesses cover shell/source fidelity,
small and large layouts, complete paginated point loading, stable query state,
save/export races, overlapping-point selection and existing composition flows.
Run the complete suites through `spikes/rapid_epub_slice/scripts/verify.ps1`;
live HTTP tests use only invented external fixture workspaces. All 26 isolated
Godot suites and the repository/OpenAPI audits passed (the repository audit
retains its existing soundtrack-size warning). The complete
Python suite passed 434 cases; the final malformed-readiness regression also
passed its 13-case service suite. A real installed `nomic-embed-text:latest`
(768 dimensions) and spaCy exercise passed 35 checks across an invented TXT and
three-page PDF, an 18-passage map, durable jobs, arithmetic, shortlist, export
alignment, original-dimensional neighbors and reopening with the model disabled.
This was in-process HTTP verification, separate from packaged GUI acceptance.

Measured backend examples on this Windows/Python 3.12 machine: a synthetic
50,000 × 768 corpus prepared in 3.073 seconds and all 50 point pages read in
16.379 seconds; a 10,000 × 768 tracemalloc run peaked at 154.8 MiB. These are
backend measurements, not a GPU/frame-rate claim or a user comprehension test.

On this Windows machine with Godot 4.6.2, OpenGL 3.3 Compatibility and NVIDIA
RTX 5080 (driver 621.01), the batched 50,000-point renderer averaged 5.86 ms
from orbit update/queued redraw to `frame_post_draw` over 12 samples (maximum
6.15 ms). A full-point CPU pick took 4.77 ms. This measures that rendering path,
not input-to-photon latency or performance on students' other hardware.

My visual approval, an unassisted student first-use session and representative
large-corpus interaction measurements remain acceptance work. Automated rendered
and HTTP journeys cannot certify those human outcomes. Genuine word-vector
analogies, OCR, other platforms, richer annotations and **ZINE-PREVIEW-001**
remain outside this delivery. Existing zine export and overflow checks remain.
