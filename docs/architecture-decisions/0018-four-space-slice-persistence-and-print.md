# ADR-0018: Four-space development persistence and print adapter

Status: Accepted for the rapid development slice only; production qualification remains open.

Date: 2026-09-04

## Context and authority

I requested four connected management spaces, explicitly saved vector
collections, independently saved poems/variants, metadata groups and printable
zines. The product specification (section 8.13) records the request. Issue #76 tracks delivery; the
existing #74 slice / draft PR #75 is the implementation context. This does not
complete production epics #55/#56/#62 or change the approved Godot/Python boundary.

## Decision

Retain exact NumPy vector artifacts. Add a Python-owned `library.sqlite3` catalog
and `library/Books` source folder. Save an embedding as a named immutable manifest
pinning compatible artifact IDs/checksums and source/group metadata revisions.
Working matrices may remain recoverably cached without becoming saved lenses.
Do not move or remove old `books` indexes. On Windows, a sibling `Books` folder
would collide with this older directory; the `library` parent avoids that risk.

Upgrade the existing workspace from schema 1 to 2 additively after a coherent
SQLite backup. Preserve original snapshot bytes/hashes and attach immutable
catalog rows with metadata/embedding snapshots/variant lineage. Combined hashes
cover both versions. Standalone poems receive internal project/session backing
without a mandatory setup step. New group/metadata operations use expected
revisions; historical members and source metadata never follow live filters.

Use ReportLab and pypdf as a bounded print adapter, with an unmodified licensed
DejaVu Sans Mono resource and accompanying notices. Freeze a template and ordered
poem revisions. Produce reader PDF, saddle-stitch imposed PDF, an exact private
manifest and font notice. Stage then publish immutable files; validate hashes on
reuse. A5/A6/half-letter are initial reviewable defaults, not universal print or
final art-direction promises.

## Alternatives

- Replacing NumPy with Chroma would not improve the required exact ranked
  semantics and would add deployment/migration work without measured need.
- Reusing one `books` directory for EPUB sources and matrix artifacts collides
  with established private data layout on Windows.
- Rewriting old snapshot JSON would invalidate hashes and historical meaning.
- Exporting Godot screenshots would couple poem fidelity to viewport size and
  violate the Python publishing boundary.
- General HTML/browser typesetting provides more layout choices but introduces
  a large runtime dependency for the current fixed monospaced print proof.

## Consequences and evidence

The new library and workspace remain local-only data, outside every Git worktree.
No source books or private poems become fixtures. Metadata remains freely authored
and qualified; no inferred demographic classifications are added. Print exports
do not copy the original UI artwork or unresolved UI fonts into publications.
The manifest is private research data and must not be shared by default.

Tests cover schema-v1 preservation/backup, revision conflicts, immutable lineage,
file rename/replacement/tamper, all-member group review, both top-k modes, atomic
compatible dependency saves, deterministic PDFs, exact poem pins, unsupported
glyph/line overflow and safe verified artifact paths. Real Godot/HTTP integration
exercises the four-space journey and a fresh-client restore. Pixel comparison
verifies a serialized reader page and its imposed counterpart.

Explicit development limits include 32 active indexes, 50 results per scope, 50
sentences per chunk, 50 poems/400 pages per zine and bounded metadata. Unsupported
complex-script shaping is rejected, never replaced with missing-glyph boxes.
Production supervision, durable jobs, complete backups/recovery, distribution,
model selection and accessible-PDF qualification remain separate work.

## Migration and rollback

No legacy source/index deletion or destructive schema rewrite occurs. The
pre-schema-v2 backup is preserved under the private root. An older engine refuses
the newer workspace; do not point it at schema 2 or blindly overwrite that file.
To inspect the old baseline, use a copied backup in a separate data root; newer
poems and publications remain in the original root. New library manifests and
publication directories must not be treated as disposable caches. Unregistered
post-crash export directories remain intact and produce a visible recovery error.

## 2026-09-04 follow-up: highlighted Signal Editions v2

I requested editor-matching word colors, provisional minimal sci-fi
PDF styling, and a clear explanation of the manifest (issue #78; ZIN-015–017).
Retain the chosen adapter and licensed font. New zine definitions select
`wisp-signal-print-v2`; no database schema changes are required.

Render marks from the pinned poem's authoritative `occurrences` word/separator
stream, with exact original/transformed-text validation and display-column
mapping after tab expansion. Saved flag 0 is `#050505` behind `#bfc9d8` text;
flag 1 is `#e55715` behind `#050505` text. A mark survives a return to the original
word if the saved editor flag does. Empty streams/missing flags do not infer
marks from a text diff or older session model; inconsistent nonempty snapshots
produce an actionable error. Vector margin ticks, broken signal bars and
registration brackets add restrained print styling outside poem text without
embedding unresolved UI assets or introducing a new font.

Dispatch by the pinned template identity. Existing v1 definitions retain v1
styling even when first rendered after this update; completed artifacts are
checksum-verified and reused unchanged. A separately saved new edition uses v2
and retains the selected exact poem revision pins. Do not rewrite v1 history or
silently reinterpret unknown templates. A rollback must use a renderer supporting
the edition's template, not silently render v2 as v1.

The UI distinguishes reading-order and imposed-print PDFs from the private JSON
manifest. The latter records edition snapshots, source/editor evidence,
layout/rendering settings and integrity fingerprints; v2 adds colors and mapped
highlight spans. It is useful for tracing and verifying the edition, not needed
for reading/printing, not a full book/vector backup and not a promised automatic
import format. Sharing this potentially private research record remains a
separate deliberate action. The visual treatment remains subject to my
review rather than becoming final production art direction.
