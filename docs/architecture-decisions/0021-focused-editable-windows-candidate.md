# ADR-0021: Focused, editable Windows candidate

Status: Proposed — implementation and private evaluation under review.

Date: 2026-09-05

## Authority and scope

I approved continuing from the integrated vertical slice, with a review the
next morning. Product specification §8.16 records the exact UX and editor-editability
requirements. Issue #86 and sub-issues #87–92 track acceptance. The explicitly
approved start is `a785da7b883b05b2bad4bd0325b8490e1bee8417`, preserving PRs #75
and #85 and their separate review gates. This is a private Windows candidate,
not evidence that all M0–M6 issues or public-release obligations are complete.

## Presentation decision

Keep Godot 4.6.2 and the original asset files unchanged. Author static screens,
dialogs and reusable rows/cards in `.tscn` files. Controllers bind named controls;
dynamic items come from authored templates. Shared themes and exported chart
parameters expose typography, spacing, colors and framing. Editor placeholders
make the hierarchy useful before a backend is connected.

Use focused page flows with menus and inspectors for secondary information.
Research separates choosing a purpose, configuring inputs, inspecting a result
and investigating evidence. Help is concise, full-word and available through
hover and keyboard focus. Original point data, methods, caveats and provenance
remain available; simpler language does not alter numerical meaning.

Do not change the poem model, selection mapping, immediate same-part-of-speech
cycling, replacement provenance or established undo/revert behavior. Persistent
operation events observe the existing actions; they are not a new prerequisite
for performing an edit. The inherited TextEdit CRLF-to-LF limitation remains
explicit until a separately reviewed fidelity implementation resolves it.

## Desktop lifecycle decision

Package `wisp-engine` with PyInstaller in one-directory form, including Python,
validated dependencies and the English spaCy model. Export a Windows Godot
application using checksum-verified official templates. The complete private
folder includes original identity assets, a versioned file-hash manifest and
launch instructions. The frozen engine contains a build receipt covering its
build identifier, source and dependency environment; reuse must match that
receipt, and a launcher cannot relabel an older engine as another build.
No installed Python, terminal or execution-policy change
is required. Ollama/model installation remains separate and user-controlled.

Godot validates the package manifest and files, launches only its own engine,
and polls a unique per-launch directory. Python creates that directory with an
explicit current-user/SYSTEM Windows DACL, acquires an OS-held data-root lock,
binds an OS-selected exclusive `127.0.0.1` port and atomically publishes a random
256-bit token and instance nonce. No token is sent on a process command line,
stored in the manifest or written to diagnostic output. Godot removes the
handshake after reading it and retains the credential in memory.

Every production request requires its bearer token, an exact allowed local Host
and no Origin header. Mutation bodies require JSON; the middleware bounds actual
received bytes to 16 MiB, including chunked requests. Domain routes remain closed
until `/v1/bootstrap/initialize` matches the instance, frontend/engine/protocol
versions, build identity and supported schemas. Read-only integrity/version
and table-shape preflight precedes all database initialization. Repeating the same accepted
initialization request is idempotent; incompatible requests do not open stores.

Health polling checks the same launch identity. Shutdown is authenticated and
instance-specific. The worker holds a handle to its Godot parent on Windows,
avoiding PID-reuse ambiguity. It requests graceful shutdown when the parent exits
and has a bounded final termination path for unresponsive native work. It never
adopts or terminates an unrelated engine or Ollama process.

The packaged default root is `%LOCALAPPDATA%/Wisp/workspace`; the older slice root
is not opened automatically. `WISP_DATA_DIR` can select another absolute external
folder. Existing source-mode startup remains a development-only loopback path.
Do not run that unauthenticated development entry against a live candidate root.

## Recovery and maintenance decision

Add a lazy, versioned `candidate.sqlite3` for immutable workflow revisions,
idempotent receipts, drafts, named wordbanks and durable job history. Initialization
marks previously queued/running work interrupted. Retry is an explicit new
attempt with verified inputs; it never claims to continue from an unimplemented
mid-computation checkpoint. Completed immutable experiments and publications
retain their original identifiers and checksums.

All domain handlers, including reads that may populate caches, join a process
operation gate. A background job holds its operation for the entire computation.
Ordinary operations can coexist. Backup maintenance requires no active operations
or pending work, captures coherent SQLite snapshots and stages verified immutable
artifacts while excluding new operations, then releases the gate for compression.
Backup work owns its maintenance gate rather than deadlocking inside a normal
operation. The independent process lock excludes a second candidate writer.

Archives declare optional source/vector omissions and exclude runtime credentials,
locks, logs, installed model files and previous backup archives. Restore verifies
the manifest, paths, bounds, schema and bytes in a new staging directory, then
publishes only to a nonexistent destination. Original historical records are not
rewritten. A new current source revision may relocate a verified managed source
path, and mutable Trash relocation fields may be rebased. Frozen publication
definitions and artifact bytes remain exact. Missing external paths stay visibly
unresolved instead of borrowing a different source.

A fresh workspace can import a portable `.wispbundle` into its backup catalog.
The import job verifies bounded archive structure, manifest, database schemas and
all declared bytes before registering a restorable record. The record identifies
the verified archive and retains its original backup identifier. Import does not
restore over the currently open workspace or modify the original archive.

Initial single-book and group preparation use the durable worker lane, with
separate frontend polling so writing remains responsive. Verified complete-book
cache entries can be reused by a new attempt; partial vector results are never
published. Cancellation takes effect between bounded provider batches. Adopting
an earlier completed job first verifies its indexes in the current workspace,
and cannot silently replace newer preparation choices or current poem text.

## Verification and release bounds

Use invented sources, text, vectors and temporary workspaces for all tests and
visual proofs. Exercise compatibility refusal before writes, duplicate ownership,
actual body limits, credential-free logs, parent death, shutdown, bundled tagging,
recovery conflicts, immutable wordbanks, retries, coherent backup/restore, original
interaction regressions and packaged UI flows. Record measured evidence in the
linked delivery issues and review PR, not a duplicate roadmap status file.

The portable candidate is unsigned. File hashes detect inconsistent or damaged
packaging; they do not establish publisher authenticity against a changed
manifest. Public asset clearance, signing/installer policy, release qualification,
my visual approval and any unimplemented broader architecture requirements
retain their existing review gates. Do not relabel a passing private smoke test
as completed production certification.

## Primary implementation references

- [Godot Windows export](https://docs.godotengine.org/en/4.6/tutorials/export/exporting_for_windows.html)
- [Godot process API](https://docs.godotengine.org/en/4.6/classes/class_os.html)
- [PyInstaller specification files](https://pyinstaller.org/en/stable/spec-files.html)
- [FastAPI application lifecycle](https://fastapi.tiangolo.com/advanced/events/)
- [Windows security descriptor conversion](https://learn.microsoft.com/en-us/windows/win32/api/sddl/nf-sddl-convertstringsecuritydescriptortosecuritydescriptorw)
- [Windows file security](https://learn.microsoft.com/en-us/windows/win32/api/securitybaseapi/nf-securitybaseapi-setfilesecurityw)
