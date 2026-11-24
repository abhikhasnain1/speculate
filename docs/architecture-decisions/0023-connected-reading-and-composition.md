# ADR-0023: Connected reading, composition evidence and concept lenses

Status: Proposed — additive implementation for private evaluation and review.

Date: 2026-10-26

## Authority and scope

I authorized all stages A–F of the Speculate implementation plan (§19),
including the advanced and previously later-stage features. Student participation
is no longer an implementation prerequisite. Product specification §8.18 (FLOW-001–012)
and technical architecture §19.6.2 define the contract. GitHub epic #100 and
stages #101–106 own execution status. The existing private candidate is preserved
on the base branch; this extends its Godot/Python and immutable-artifact boundaries.

## Decisions

### One connected workspace

Explore remains the entry point for a complete prepared corpus. The compass,
wording comparison, source-order ribbon, alternate-model check and measured
context retain their computations as contextual checks. Only the duplicate
constellation creation entry is retired; saved experiments, list and 2D access
remain inspectable. Native Godot scenes own the new focused reading, writing,
draft, axes and inquiry-history views. Selection and word cycling in the editor
retain their existing meaning.

Contextual analysis requests carry `source_experiment_id`; the engine binds them
to that map's ordered indexes, source metadata, model and artifact checksums.
Changing the writing collection or deleting a live collection entry cannot
silently substitute different sources. A deliberate second-model check must use
the exact same passage identities. Historical evidence remains readable if the
original vectors are unavailable, while a new computation clearly refuses.

### Project-owned evidence

`InquiryStore` uses the existing workspace database. Four additive tables retain
immutable revisions, a current pointer, mutation receipts and frozen job requests.
No table is created merely by importing the application or exporting its API
contract. Expected revisions and idempotency keys protect changes; job inputs are
deep-copied before queueing, and completed workers never activate a vocabulary.
Backup preflight validates the additive tables and their checksums; project copies
retain inquiry revisions and identify their origin.

Passages retain exact source, preparation, map and text identities. Notes attach to
one passage or a pair with Unicode character offsets, end-exclusive, validated
against the exact quoted text. A note revision or removal leaves earlier evidence
available. A judgment is reader-authored and does not alter ranking or source text.
Browse, completed search and captured-writing discovery have distinct recorded
origins; a query origin is accepted only if its result actually contains the passage.

The bounded inquiry supports up to 32 selected passages/200,000 characters for
vocabulary preparation, 256 current notes, 128 adopted banks, 128 compositions and
4,096 revisions. Notes and individual quotations support 4,000 characters. The
stored-state and API byte limits also apply. Limits return a clear refusal and
leave earlier evidence readable; they do not truncate accepted text.

### Explicit passage vocabulary and source return

Selected passages reuse the existing spaCy source-observed candidate pipeline,
retrieval evidence and `CandidateStore`. A completed preview is a recoverable
wordbank. A separate adoption operation validates the project, inquiry revision
and bank checksum before recording it. Godot also rejects activation if the
project or active vocabulary changed while the response was pending.

Manual browse selections have no invented score or rank. Completed ordinary or
composition queries preserve their actual scores as origin evidence, without
sorting selections from incompatible models into a combined ranking. Adoption
replaces the candidate pool; accepted words and their existing undo/source evidence
remain unchanged. The inspector and history offer explicit source-return actions;
normal word clicks continue cycling replacements.

### Captured text and fixed-map comparisons

An explicit action captures a selected editor span/current line, the transformed
word's entire line, a full current draft or a historical after-text. A report-only
capture can be recorded without model encoding. Analysis accepts at most 8,192
characters, with the actual model's non-truncating input limit also enforced;
report captures accept up to 20,000. Nothing silently narrows a full draft.

Probe records retain exact UTF-8 text hash, user-facing version label, selected
text/draft role, query encoding profile, frozen corpus/model identity and retrieval
settings. They rank original vectors. Comparisons require matching settings and
report retained, gained and lost top-result membership, including scores/ranks on
both sides. These categories describe the selected result cutoff, not literary
quality or the disappearance of meaning. Distinct composition markers reuse the
saved projection and never refit corpus points.

### Concept lens convention

Retain the original PCA. Each separately saved lens defines one to three exact
negative/positive phrase pairs, encoded with the corpus model's declared query
profile. For each normalized passage vector `p`, axis `j` is:

`cosine(p, positive_j) - cosine(p, negative_j)`

The range is within −2 to +2; a positive value favors the positive pole, and zero
means equal similarity, not absence of a theme. Unused dimensions are zero-padded.
No per-axis normalization, orthogonalization or invented independent meaning is
applied. Identical/near-identical poles, weak corpus ranges and related contrasts
have explicit warnings. Exact raw values, formula, roles, poles and numerical
evidence are retained under a separate immutable lens/projection identity.

All passage points are paginated from the existing map. Query and draft markers
use the same cosine-difference transform. Under this lens, raw and normalized
nonzero query vectors have the same cosine direction; the zero vector has no
defined cosine coordinate. Retrieval and source identities remain unchanged.
Optional camera-aligned axis guides expose origin and direction without changing
point coordinates. An axis example browser selects the lowest, nearest-to-zero
and highest observed passage values, retaining exact raw values and source
identity. These are corpus examples, not inferred labels or objective themes.

### Readable inquiry and export

The in-app report follows recorded pairs, observations, adoptions, accepted changes
and captured compositions. It does not infer causality between adjacent steps.
Exact event links require a confirmed saved event with matching captured text;
ordinary typed edits retain their distinction from sourced replacements.

A report/export freezes a coherent inquiry revision before queueing. The ZIP
contains readable Markdown, structured evidence, selected recorded analyses,
recoverable vocabulary references and a checksum manifest. Full selected source
passages require a separate explicit inclusion choice; user-chosen quotes and
composition text are deliberate report contents. It never includes original source
files or the whole unselected corpus. It complements existing reproducible research
exports and workspace backups; it is not a zine page preview.

## Compatibility and consequences

Existing workspace records and experiments are not rewritten. Unknown legacy
source history remains unknown. Python retains canonical storage and numerical
work; Godot receives bounded API records rather than reading databases or vectors.
Saved notes, sources, comparisons and lenses can be read offline; new encodings
need the matching installed model. No new dependencies, model downloads, platform
switch, source format or application identity migration are introduced.

New inquiry data requires this application version. For rollback, preserve a
workspace backup; an older binary must refuse unsupported tables rather than
delete or reinterpret them. Removing frontend code does not remove saved evidence.

The bounded records and synchronous reading of saved artifacts favor transparent
local investigation over arbitrary-scale annotation. Corpus size still depends on
the existing full-map limits and available hardware. Mathematical reproducibility
does not establish semantic validity, authorial intent or educational effectiveness.

## Verification

New inquiry tests cover quote offsets/Unicode, frozen request replay, stale
adoption, exact captures, compatible comparison, raw lens formulas, complete
pagination, corruption refusal and offline evidence. Existing analysis, editor,
API/security, backup/recovery and packaging suites remain required.

The optional `tests.inquiry_live_model_proof` uses eight invented passages with an
already-installed model. The installed Nomic check on 26 October matched direct
cosine-difference coordinates to a maximum error of `2.22e-16`, preserved base PCA
and query ranking, and read the completed records with the provider unavailable.
It is a numerical smoke test, not an interpretation benchmark; the alternate
supported model was not installed and was not downloaded for testing.

The source verifier and the real-loopback Godot journey use synthetic fixtures.
Review/merge, my visual acceptance and public-release qualification remain
separate from automated checks.

Source verification on 26 October 2026: **473 Python tests and 27 isolated Godot
suites pass**. The real-loopback Godot journey also passes with rendered layouts
at 800, 1180 and 3440 pixels: paired exact quotation, note, vocabulary preview and
adoption, accepted replacement and source return, recorded versions/comparison,
probe-origin shortlist, concept-lens save/reopen and checksum-verified report ZIP.
The contextual check deliberately changes the writing collection and proves it
still uses the frozen map's sources. Inspection found and corrected stale
adoption, note-anchor, projection/neighbor/marker, source-return and history-order
edge cases; their regression checks are retained.

Repeat source checks with `scripts/verify.ps1`; run `tests.fixture_service` with
`--seed-library` in an expendable external workspace for
`godot/tests/test_inquiry_http.gd`. Normal isolated headless Windows runs may log
the existing root-certificate-store warning; the loopback HTTP journey and
functional checks do not depend on that certificate store.
