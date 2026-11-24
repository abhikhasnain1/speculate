# ADR-0024: Exact publication previews and Windows release preparation

Status: Proposed implementation for evaluation and review

Authority: my authorization; product specification §8.11 and Phase 6/7;
technical architecture §19 and §§21–24; implementation plan §20.
Tracking: #56 (#108–110), #57 (#111–112). Builds on ADR-0018/0020/0021/0023.

## Context

Existing immutable Signal Editions export reader and imposed booklet PDFs from
exact saved poem versions. The studio needs saved editable drafts, reusable
collections, broader layout choices and a preview of every actual output page.
The existing Windows candidate also needs an installable, verifiable lifecycle
without treating private smoke evidence as public-release qualification.

## Decisions

Keep Python ownership of text snapshots, layout, pagination, rasterization,
canonical records, durable jobs and artifacts. Godot owns focused native editable
Choose, Design, Preview and Export scenes. All page images cross the authenticated
API; Godot does not open Python-owned databases or publication storage.

Extend the existing ReportLab/pypdf adapter with a separately identified studio
template; retain the v1/v2/v3 paths. Use pypdfium2 to rasterize the actual frozen
reader PDF for previews. This avoids rendering a second approximation in Godot.
The alternative of separate frontend text layout would require equivalence
proof and risks changing lineation; a new general publishing engine is unnecessary
for the bounded PDF target. New dependency versions and notices are pinned.

Keep exact poem revision/figure pins, layout settings, title metadata and optional
notes in versioned drafts and reusable collections. Saved editions and completed
previews are immutable. Preview jobs freeze the requested revision before queueing;
export requires the reviewed preview identity. Later edits cannot mutate it.
Use expected revisions and idempotency keys rather than overwriting stale saves.

Layout controls preserve authored text and occurrence evidence. Support original,
transformed and comparison views, expressive/print-friendly themes, explicit
typography/page choices, front/closing matter and optional provenance/process
notes. Vertical pagination may add publication pages without changing poetic
lines. Too-wide lines, missing glyphs/resources and excessive input produce
actionable refusals; there is no silent reflow, shrink or font substitution.

The studio uses additive recognized workspace tables and checksummed artifacts in
the existing managed publication tree. Backup/import validates their shapes and
payload hashes. Older binaries must refuse unknown tables rather than reinterpret
them. Reusing a legacy edition creates a new draft; it never upgrades that edition.

Windows preparation uses a per-user installer and immutable versioned application
directories. User data remains outside application payloads. Installer tests use
task-owned disposable locations; uninstall must not remove user workspaces or
unrelated files. Rollback preserves newer data and relies on the existing schema
compatibility refusal when an older executable cannot read it.

Signing and public-release qualification are explicit gates. A checksum is not a
publisher signature. The readiness report must fail closed for unresolved asset
permissions, missing signatures or unperformed qualification. Signing credentials
and external permissions are not invented, purchased or inferred. No automatic
updater, bundled Ollama, public upload or cross-platform release is introduced.

## Verification and consequences

Required evidence includes legacy compatibility, exact publication text/flags,
multi-page layout and every-page visual inspection, frozen-preview/export identity,
stale-save/job cancellation, optional-page privacy, backup/restore and source checks.
Native UI journeys exercise responsive page navigation, zoom, overflow recovery
and explicit export through the real API. Release evidence separates isolated
installer lifecycle, packaged worker/app tests, measured performance and genuinely
clean-machine testing. Results and remaining external gates are recorded with the
final build; proposed behavior is not evidence of a passed check.

The extra rasterizer increases the native package size and requires bundled
notices. Raster previews are bounded derivatives; vector reader and imposed PDFs
remain the publication outputs. This is not universal-script typesetting, tagged
accessible PDF, a source-PDF viewer, or a substitute for source rights review.

## Evaluation evidence (2026-10-26)

The integrated source passed 511 Python tests in a clean constrained environment
and 28 isolated Godot suites. A real authenticated studio journey retrieved every
page image, rejected missing credentials, restored saved drafts/collections/designs,
and verified that explicit export preserved the frozen reader and imposed PDF
hashes. Native scenes were inspected at 800, 1180 and 3440 pixels wide. All sixteen
pages of two invented publications were visually inspected, including comparison,
multi-page two-column text, provenance and booklet padding. Technical manifest
instructions are kept outside the publication; author-supplied closing notes remain.
The frozen worker also rendered twelve authenticated preview pages and exported
matching reader/booklet bytes across a fresh-credential restart. Pre-populated
catalog testing caught a selection race during refresh; confirmed save identities
now remain selected, hidden/missing selections cannot act on another record, and
the native restart check verifies that unrelated saved record hashes are unchanged.

The release checks passed 29 focused tests and thirteen isolated native installer
lifecycle/refusal checks, including repair, update, retained rollback, safe uninstall,
junction refusal and unowned-directory refusal. These are development-host checks,
not clean-machine qualification. The clean dependency audit found no published
advisories for 62 checked PyPI packages after compatible pin updates; the off-PyPI
English model wheel is recorded separately and native components are outside that
audit. The renderer is pinned to pypdfium2 5.14.0 / PDFium 156.0.8076.0.

Final packaged-worker/application, installer and integrity receipts belong beside
the exact evaluation build and in the linked GitHub review. Public release still
requires verified original asset/font rights, application identity/icon review,
real publisher signing credentials and successful signing, clean-machine lifecycle
qualification, and my release review. No private evaluation result substitutes
for those gates.
