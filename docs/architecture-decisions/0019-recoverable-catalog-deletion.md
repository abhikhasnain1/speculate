# ADR-0019: Recoverable catalog deletion

Status: Accepted for the development slice only.

Date: 2026-09-04

## Context and authority

I requested deletion of books, embeddings, poems and zines and an audit
of related management flaws. Product specification §8.14 / issue #77 govern this extension of
the four-space slice in #76 and draft PR #75. The approved Python-owned storage,
immutable provenance and original visual identity remain unchanged.

## Decision

Use recoverable Trash rather than cascading physical erasure. Offer the same
operation for group definitions. Keep four primary spaces; Trash is a utility.
Library schema 1→2 and workspace schema 1/2→3 add independent tombstone/lifecycle
tables after coherent, non-overwriting backups. Old engines refuse these newer
schemas. Do not change immutable poem revisions, embedding manifests, zine
definitions/exports or snapshot hashes.

A preview names the target and describes retained dependent work. Explicit trash
requires expected entity revision and Trash generation; restore requires the
current generation. Preserve the generation after restore to reject stale
delete–restore–delete confirmations. Active lists/counts exclude trash before
limits. Current modifications and new use of trashed references are rejected;
historical inspection is preserved.

Move only verified managed source copies into private `Trash/Sources`, retaining
the original selected import file. Journal exact source/destination paths and
hashes before work. Exclusive destination publication prevents overwrites.
Recovery rechecks state/generation before continuing. Restore collisions get a
new managed filename; changed/unrelated bytes are never moved. Partial failures
remain visible as recoverable attention states. Module import and application
registration remain storage-lazy; reconciliation occurs on library/Trash use.

Named embedding deletion retains shared working matrices. Poem deletion retains
all revisions and variant/zine pins. Zine deletion retains its local PDF artifacts;
external copies are outside the action. There is no purge or secure-erasure UI.

UI replies reconcile only their submitted draft/state. A newer edit is kept and
rebased after a save; stale loads are refused. Dirty zine/workspace replacement
requires confirmation. A saved zine is listed even if rendering fails. The first
follow-up scope also fixes stale group membership, filter and navigation state.

## Alternatives and consequences

- Hard deletion would break shared provenance and make accidental loss harder to
  recover. It requires a separately designed dependency-aware purge policy.
- Cascading deletion would remove objects the user did not select.
- Hiding source cards without moving their managed copies would leave Books
  inconsistent with its active-file view and invite accidental resurrection.
- Modifying immutable rows would invalidate existing evidence and zine pins.
- Trash deliberately retains storage; deletion is not promised disk reclamation.
- Source recovery is bounded, single-engine development behavior, not a substitute
  for production process locking, durable jobs or complete crash recovery.

## Evidence and rollback

Invented fixtures test duplicate managed copies, originals, changed/missing files,
restore collisions, unsafe paths, interrupted moves, stale recovery, revision and
generation conflicts, migration backups and active-list limits. Tests verify exact
snapshots/shared matrices/publication files remain intact, no eager default-store
access occurs, and real Godot/HTTP deletion/cancel/restore preserves an open draft.
UI tests cover partial recovery notices, stale reads and save-in-flight edits.

Retain the pre-upgrade backups and all new data. An older engine must not be pointed
at the upgraded databases. To inspect an earlier baseline, use copied backups in
a separate private root; do not overwrite current work or move new source files
back by guessing paths. Restore via the compatible engine and journaled paths.
