# Speculate

Speculate is a local-first studio for reading across texts and composing with them. You add source texts, embed
them into databases with a local Ollama model, **Observe** a database as a map (3D, plus a 2D chart that plots
every passage at its similarity score), save the passages you found as an immutable **paragraph group**,
**Compose** by swapping words in your own text for same-part-of-speech words taken from that group (every swap
remembers the exact passage and offset it came from), and lay the result out as a **Zine** on a freeform canvas, with
change marks, the passages it borrowed from, optional riso ink colours and a print-ready PDF (an 8-page one-sheet, a
16-page two-sheet, or a reader PDF). Everything runs on your machine; nothing is uploaded.

The app is an Electron + React desktop app (`desktop/`) talking to a local Python engine (`engine/wisp_slice/v2/`, REST
under `/v2`). The earlier Godot client has been retired (see the notes at the end of this file).

| Read | |
|---|---|
| `desktop/src/features/wiki/articles/` | The in-app Wiki: feature tour, shortcuts, troubleshooting |
| `../../docs/domain-spec.md` | The engine contract |
| `../../docs/RELEASE_NOTES.md` | What this release contains |
| `scripts/VERIFYING.md` | How to verify a checkout |
| `../../packaging/windows/README.md` | Building and checking the Windows package |
| `desktop/README.md`, `engine/README.md`, `engine/wisp_slice/v2/README.md` | Per-part notes |

## Run from source

Prerequisites: a repository checkout, Node 24, Python 3.11+, spaCy's `en_core_web_sm`, and (only for creating real
databases) a running local Ollama with an embedding model such as `nomic-embed-text`.

```powershell
Push-Location ./engine
python -m pip install -e ".[test]"
python -m spacy download en_core_web_sm
ollama pull nomic-embed-text      # only needed to embed new databases
Pop-Location
Push-Location ./desktop; npm ci; Pop-Location
```

1. Start the engine (a terminal; development service on `127.0.0.1:8765`): `./scripts/start_engine.ps1`
2. Start the app (second terminal): `cd desktop; npm run dev`
3. **Mock mode** (no engine, no Ollama, invented content, for design work and tests): `npm run dev:mock`.

If PowerShell refuses scripts, run them as `powershell -NoProfile -ExecutionPolicy Bypass -File <script>` (this
only affects that one process).

## Where data lives

Speculate (`/v2`) stores everything in one folder, `%LOCALAPPDATA%\Speculate\data-v2\` (override with the
`SPECULATE_DATA_ROOT` environment variable before starting the engine): `speculate.sqlite`, vector files, zine
images and `exports/` with your PDFs. Your source files are referenced in place, never copied or changed.
Settings, Data shows the folder and backs it up to a .zip or restores it. **The old Wisp data
(`%LOCALAPPDATA%\Wisp\...`) is untouched**: Speculate never reads, imports or modifies it. When the packaged engine is
started with an explicit `WISP_DATA_DIR` (a test or alternative profile) the Speculate data goes to a sibling
`<folder>-speculate-v2` instead, so isolated runs never touch the real data.

## Verify

One command runs everything for the app and exits non-zero on any failure (typecheck, lint, licences, vitest, the
contract suite against mock and real engine, Playwright end-to-end, engine pytest):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File ./scripts/verify_desktop.ps1 -PythonExecutable '<path-to-python.exe>'
```

Details and opt-in checks (real Ollama, packaged build) are in `scripts/VERIFYING.md`.

## Windows build

The private evaluation build is an unsigned zip (and NSIS installer) of `Speculate.exe` with the frozen engine beside
it; Python, the English tagging model, the engine and the fonts are bundled, and Ollama is a separate dependency,
needed only to embed new databases. `START_HERE.txt` in the package is the end-user guide. Building it is described in
[packaging/windows/README.md](../../packaging/windows/README.md).

## The retired Godot client

`godot/` held the previous Godot 4.7 client and is removed from the build, test and packaging paths. **Do not run an
old Godot build against a `data-v2` folder the new engine has opened**: the engine migrates zines to the freeform
model, which the Godot client cannot preview or export. The engine still serves `/v1` and the legacy zine renderer
for compatibility.

---

# Legacy: the earlier Wisp slice (retired v1 UI)

The sections below describe the previous Wisp workflow (Books, Explore, Poem, Publish screens) and its
`/v1` API, which the engine still serves for compatibility. The Godot screens they describe are retired.

## The previous integrated slice

For the private Windows candidate, extract the complete supplied application folder
and open **Wisp.exe**, the retained compatibility launcher. Python and the English word-tagging model are bundled;
no terminal or PowerShell execution-policy change is needed. New semantic
processing uses the separately installed local Ollama embedding model.
The [Windows build guide](../../packaging/windows/README.md) describes packaging
and verification. The Godot client of that slice was retired in favour of the
Electron app in `desktop/`; it remains in git history.

This application connects the local research loop to native Godot screens.
The Speculate exhibition redesign follows the approved white, electric-blue
and dark-navy reference, with essential visible text and smooth transitions.
The legacy reference project, Python ownership and existing Wisp storage/API
identifiers remain unchanged. The underlying creative loop is:

1. Godot selects a local EPUB, UTF-8 TXT or text-bearing PDF and asks Python to inspect it.
2. The engine follows EPUB spine order, preserves TXT paragraph/line locations,
   or extracts PDF text with page references. Unsupported sources are refused.
3. The user reviews and can override every proposed section before indexing.
4. The user chooses original paragraphs or sentence windows of 1–50 sentences
   within each paragraph, and an available configured embedding model on the
   Books screen. Ollama embeds those chunks; NumPy ranks a requested top 1–50 per book or
   across the selected group, according to the visible retrieval-mode choice.
5. spaCy derives fourteen lexical POS groups from only those retrieved passages,
   retaining the source-observed form, lemma, morphology, exact parent-paragraph
   offsets, section, book, rank, and score provenance.
6. Transmitting a poem asks local spaCy to tag each word in the context of the
   whole poem. The first click replaces that occurrence with a same-POS candidate;
   further clicks cycle its candidates and original word. No candidate-list click
   or Apply button is required. Undo and revert preserve surrounding spaces, tabs,
   punctuation, and lines.

The original slice belongs to [issue #74](https://github.com/abhikhasnain1/wisp/issues/74).
The integrated candidate is tracked in [issue #86](https://github.com/abhikhasnain1/wisp/issues/86).
The browse-first Speculate extension is tracked in
[issue #94](https://github.com/abhikhasnain1/wisp/issues/94) and retains the broader
architecture and release review gates.

The candidate is available for private evaluation and visual review.
The existing Python pipeline and immediate same-POS word-cycling behavior are
retained. Public-release qualification remains separate.

## Start the legacy slice from source

Prerequisites are a complete repository checkout, Python 3.11+, Godot 4.7, a running local Ollama service,
`nomic-embed-text:latest`, and spaCy's `en_core_web_sm` model. From this slice
directory, run the one-time setup as:

```powershell
Push-Location ./engine
python -m pip install -e ".[test]"
python -m spacy download en_core_web_sm
ollama pull nomic-embed-text
Pop-Location
```

Start the engine in one terminal:

```powershell
./scripts/start_engine.ps1
```

Start Godot in a second terminal, either with `godot` on `PATH`:

```powershell
./scripts/start_godot.ps1
```

or by supplying the Godot 4.7 executable explicitly:

```powershell
./scripts/start_godot.ps1 -GodotExecutable '<path-to-godot.exe>'
```

If PowerShell says that running scripts is disabled, invoke each helper in a
single process with the policy override below. This does not change the saved
execution policy for your account or computer:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ./scripts/start_engine.ps1
```

In the second terminal:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ./scripts/start_godot.ps1 -GodotExecutable "<path-to-godot.exe>"
```

## Browse prepared sources

The connected workflow is tracked in [issue #100](https://github.com/abhikhasnain1/wisp/issues/100),
with its data and mathematical conventions in
[ADR-0023](../../docs/architecture-decisions/0023-connected-reading-and-composition.md).

Open **Explore** in the main navigation or **Explore prepared sources** on the
arrival screen. Choose a compatible prepared collection; its saved map opens
without a search. If the collection has no map yet, prepare the map once using
its existing vectors. Preparing a map does not re-embed those sources.

Rotate, pan and zoom using the chart's help, or select passages in the linked
list. Selection immediately shows the source title, location and exact text.
**Read surrounding text** adds context. The linked list also lets you select
individual passages whose dots overlap. Narrow windows separate Map, Passages,
Source and Shortlist into tabs.

Expand the search tools for ordinary text search or choose **Arithmetic** for
expressions such as `scifi + gorilla - Philippines`. Adjust term weights to
change ranking on the same fixed map. Clear search to return to browsing.
Distances in the map are an approximation; retrieval uses the full embeddings.

Open **Arithmetic guide** beside the search controls for examples, typing rules
and plain-language help reading results. **Use example** fills the query draft;
it waits for **Search map** and preserves the displayed results and your writing.

## Read, compose and return to sources

From Explore, open the connected inquiry to pin two passages, read their context,
select exact quotations and save your own notes. The shortlist stays optional.
**Nearby on this map** uses displayed positions; **Closest according to the model**
uses the original embeddings. These can disagree.

Choose passages in the writing panel, preview their observed vocabulary, then
choose **Use for writing**. This replaces the active wordbank and leaves the poem
unchanged. In Writing, click words to cycle as before. **Poem actions → Trace this
choice**, the word inspector and saved change history return to recorded sources.

**Poem actions → Explore selected text or line** captures the editor selection or
current line; in Transform mode it captures the selected word's whole line.
**Explore this draft** captures the full current text. **Record this version**
saves evidence without encoding; **Analyze this version** explicitly searches the
prepared map. Later edits never rewrite a completed version. Compare two versions
to inspect retained, gained and lost result passages. Those categories depend on
the chosen result count and do not rate writing quality.

The axes panel saves one to three phrase contrasts as a concept lens. For example,
negative **home**, positive **exile** places each passage by its similarity to
“exile” minus its similarity to “home”. Zero means equal similarity. Switch back
to the automatic PCA map at any time; neither view changes search rankings.
Warnings identify weak, identical or closely related contrasts.
Optional axis guides show the origin and directions as you rotate the map. The
axis examples let you open passages with the lowest, nearest-to-zero and highest
observed values, alongside their exact scores and source text.

Contextual research results offer **Show passage on map** to return to their
original prepared map. This preserves the completed search and camera; a result
from another map cannot silently replace the current source selection.

Inquiry history provides a readable report and a deliberately scoped export.
Quotes and captured writing are included; including full selected source passages
is a separate choice. Saved evidence remains readable offline. Fresh analysis
needs the matching local model. The report is separate from a complete workspace
backup and from zine publishing.
After searching, **What do these highlights mean?** opens the reading help
directly. Highlights mark the model's closest matches in the prepared sources,
even when those matches are weak. Query words need not appear in a passage,
subtraction does not exclude words, and similarity scores are not probabilities.

Open or create a project to **Save exploration** and maintain its passage
shortlist across searches and restarts. Export captures the completed result
and current saved shortlist in a research ZIP, with vectors, row identities,
projection, query evidence and checksums. This contains private source text;
it is different from a zine PDF and from a workspace backup.

Current map limits are 32 compatible indexes, 50,000 passages and 256 MiB of
vectors, whichever applies first. Every supported point is loaded; the PCA fit
uses a disclosed deterministic sample of at most 384 rows. These are capacity
boundaries, not a performance guarantee for every machine. TXT must be UTF-8;
PDF must contain extractable text. OCR and complex page reconstruction are not
supported. Read extraction warnings before preparing sources.

**Resume recent work** opens the latest saved session. The optional **Quick
guide** can be skipped or replayed. Writing shows the word bank actually adopted
for replacements, separately from later exploratory searches.

## Guided experience

1. **Arrival:** The original title, HUD artwork, and music introduce Wisp. Continue
   into the workflow or use the navigation to revisit a stage.
2. **Prepare books:** Add an EPUB, TXT or PDF, review its text, source locations and
   warnings, and prepare the reviewed selection. Use **Check model** to verify an
   actual local embedding before preparation. Current progress and actionable errors remain
   visible. Explicit imports are copied into the private `library/Books` folder,
   never into the Godot project; the original file is left untouched.
3. **Explore vocabulary:** Enter a semantic probe, choose 1–50 results,
   and choose per-book or combined-group ranking. Inspect the
   retrieved vocabulary, word families, morphology, and source details when needed.
4. **Write and transform:** Give the poem its own screen. Return to earlier stages
   without clearing the running draft, transformations, reviewed book selections,
   or retrieved vocabulary.

Each stage is a separate view; horizontal scrolling is not the navigation model.
The persistent shell keeps the soundtrack running across screens, with mute and
volume controls and a reduced-motion option for the decorative effects. Named
projects, sessions, poem revisions, and indexed books can be saved locally and
reopened after restart. The candidate also saves recovery drafts and immutable
editing history. Recovery is available through Workspace tools; explicit poem
and session saves still define your named versions.

Paste or write the poem, then choose **Transform poem**. When tagging finishes, click a
word to cycle through its matching category. The category and applied word's
provenance follow the current occurrence in the on-demand source inspector;
browsing that inspector does not change the poem. Left/Right selects an occurrence and Enter/Space cycles it
when the poem has keyboard focus. **Undo**, **Restore word**, and **Edit poem**
remain available. Tags describe the transmitted poem and stay stable throughout a
cycle; editing and retransmitting runs a fresh analysis.

One bounded-client limitation is explicit: Godot's `TextEdit` canonicalizes CRLF
input to LF on assignment or paste. The Python API and pure poem model preserve the
exact string they receive, while the Godot editor and saved slice workspace use
canonical LF line endings. Tabs, blank lines, other whitespace structure,
punctuation, and Unicode text remain preserved. This does not change the production
requirement for fully lossless poem fidelity.

The current English model can misclassify unusual poetic language. This slice
supplies `ADJ`, `ADP`, `ADV`, `AUX`, `CCONJ`, `DET`, `INTJ`, `NOUN`, `NUM`,
`PART`, `PRON`, `PROPN`, `SCONJ`, and `VERB` alternatives. A word whose category
has no retrieved alternatives remains unchanged, with an explanation. The user
can correct an occurrence's POS and can prefer source forms with matching grammar.
Candidate forms are observed in source passages and remain browsable by lemma,
POS, and morphology; the slice does not manufacture an inflection and label it as
source evidence. Each occurrence has its own cycle. A new scan preserves existing
edits and their provenance while restarting cycles against the new result set.

Use **Projects and library** for four connected management spaces: **Books, Poems,
Groups and Zines**. Projects and sessions remain available behind a context
button but are not required before saving an independent poem. Save named work
before updating the client and use a verified backup before moving it. Restart
both the Python engine and Godot client after updating this slice so the current
API, persistence schema, and UI contract are loaded together.

## Four-space workspace

- **Books / Book Texts:** Import EPUBs into the private Books folder, scan files
  placed there, edit card titles/authors, expand metadata and freely add/edit/
  remove fields. Reveal the source file without relying on its filename for
  display identity. Metadata can be literal text or typed JSON values/lists.
- **Books / Embeddings:** Explicitly save a named collection of working indexes,
  including its chunk/model settings and frozen book/group metadata. Load it
  again without re-embedding. Recoverable working/legacy indexes remain available
  in a separate collapsed list; indexing does not silently create a saved lens.
- **Poems:** Save the exact current snapshot, title, authors and metadata; choose
  an independent poem, linked variant, or new revision. The same save form asks
  whether to save unsaved source embeddings. Declining still saves the poem and
  source evidence. Different historical model/chunk configurations are saved as
  separate compatible collections, never mixed into one vector space.
- **Groups:** Combine multiple metadata filters with ALL/ANY matching and/or
  explicit members. Read poems in a non-editable gallery and move between group
  poems in the studio with unsaved-work protection. For a book group, review
  every member and use **EMBED REVIEWED GROUP** with one chunk setting. Choose
  top-k per book or combined on the vocabulary screen; five means five per book
  or five total, respectively. A saved collection freezes its membership.
- **Zines:** Open the four-step publishing studio: **Choose → Design → Preview →
  Export**. Select exact saved poem revisions and figures, reorder them, and save
  reusable collections. Save/reopen draft revisions and reusable designs; archive
  unwanted drafts, collections or designs without deleting their history.
  Choose original, transformed or comparison pages, the Signal or print-friendly
  theme, page size/orientation, one or two columns, margins, text size and spacing.
  Optional cover metadata, opening/closing notes and source records stay separate
  from poem text. Existing editor marks remain unless deliberately disabled;
  original comparison pages do not invent marks from transformed offsets.

**Save draft and preview** freezes that revision and renders every actual reader
PDF page. Browse the pages, zoom and inspect fit; the default fits the whole page.
Changing the draft invalidates its current preview approval. Confirm the reviewed
preview before exporting the exact same PDF bytes. Overflow errors identify the
poem revision and line; change a layout setting or edit deliberately, then generate
a fresh preview. Narrow screens keep the same steps with scrollable controls.

Export includes a reader PDF, saddle-stitch-imposed PDF, exact private manifest
and font notice. Reader pages are padded to a multiple of four for booklet
imposition; blank padding pages are visible in the preview. Print the imposed PDF
at actual size, duplex short-edge, then fold/nest/staple. Review a test sheet for
the printer's duplex orientation before a print run.

Zine exports use a licensed monospaced print font; the original Godot assets and
fonts are unchanged. Long lines and unsupported glyph/shaping produce a clear
error, not silent wrapping/shrinking or missing-glyph boxes. Explicit newline
sequences paginate and display tabs use four-column stops; exact source strings
remain in the manifest. **The manifest is a private research archive and can
include source passages and local file references. Share the reader/print PDFs
separately unless intentionally sharing that archive.**

The manifest is a JSON record of the edition's exact poem revisions,
editor/source evidence, layout/print settings and file fingerprints. It helps
trace and verify how the edition was made; you do not need it to read or print
the PDFs. It is not a backup of complete books or vector databases, and there is
no automatic manifest-import workflow.

Highlights use saved occurrence flags, including previously edited words cycled
back to their originals. Empty/missing marks are not guessed from a text diff or
older session. Save a new poem revision first if you want current editor changes
in a zine. Existing v1/v2/v3 editions keep their original styling and verified
export files. Load an edition as a new draft to create a separate studio v4
edition from its exact pins. Preview never silently upgrades an old template.
The studio uses the licensed DejaVu publication font and the existing palette;
it does not include unresolved UI artwork in the PDFs. Additive publishing records
and preview artifacts participate in verified workspace backup/restore. See
[ADR-0024](../../docs/architecture-decisions/0024-publishing-studio-and-windows-release.md).

The catalog expansion is tracked in [issue #76](https://github.com/abhikhasnain1/wisp/issues/76).
The later candidate adds private Windows packaging, durable preparation and
processing attempts, recoverable drafts and verified portable backups. It does
not complete unrestricted typography, arbitrary model configuration or every
broader architecture milestone. Current bounds are 32 active book indexes,
500 catalog cards, 50 poems/400 pages per zine.
Additive workspace schema-v3 and library schema-v2 migrations preserve old
snapshot rows/hashes and create coherent pre-migration backups. Do not delete the private data root:
it now holds sources, saved poems, collections and publications as well as caches.

### Deleting and restoring work

Every book, saved embedding, poem, zine and group card offers **MOVE TO TRASH**.
The confirmation identifies the item and explains dependent work that is retained;
Cancel is focused by default. **Trash** is a secondary utility alongside
the four spaces. Restore puts the same catalog identity back without rewriting
saved poems or publications. Stale confirmations are rejected.

Book deletion moves only matching copies inside Wisp's Books folder to private
Trash, never your original import file. Reimporting the same deleted book asks
you to restore it. Shared vectors, poem revisions, variant history and existing
zine snapshots/PDFs are retained. **This is recoverable deletion, not permanent
erasure or disk cleanup.** Failed/partial source moves remain visible in Trash
for recovery. A restored filename may differ to avoid overwriting another file.

Deleting an open poem leaves its current words and save details as an independent
unsaved draft. Save it to create a new poem, or restore the deleted saved poem.
Metadata and zine edits typed during saves are retained; replacing dirty work is
guarded. Saved zines remain visible when export fails so their Export action can
be retried. See [issue #77](https://github.com/abhikhasnain1/wisp/issues/77).

## Original assets and private-use boundary

The source client loads original PNGs, JetBrains Mono and Jumpers fonts, and the
ambient WAV from the repository root. The packaged client loads the unchanged
copies in its `identity` folder. The studio anchors its interface to
near-black `#050505` and orange `#e55715`; `Asset 9.png` belongs only to the
transmit action, while `Asset 20.png` is active on the poetry signal surface. No
generated filler artwork is introduced. The source prototype's idle-glitch and
short-transform cadence remains the motion reference, with reduced motion as a
functional alternative. The source slice directory alone is not a standalone
application. A clone must include
the actual Git LFS WAV content, not just its pointer file, for the music to play.
Asset-loading warnings should be addressed before judging the restored look.

The legacy scene and asset binaries remain the design reference. The soundtrack
is Rorschakk's **“Rorschakk - 130bpm dark ambient sci-fi suspenseful beat loop.wav”**,
[sourced from Freesound](https://freesound.org/people/Rorschakk/sounds/636989/)
under CC BY 4.0; see the repository's `THIRD_PARTY_NOTICES.md` and
`ASSET_LICENSES.yml` for attribution and the local-copy qualification. The retained
PNG and font rights checks are still unresolved where recorded. Authorization to
use the private prototype assets does not authorize public redistribution, and
restoration does not change any license status.

## Verify

Run the synthetic Python tests and Godot original-asset, lossless-text/POS-cycle,
chunking/top-k, workspace persistence, controller, navigation,
atmosphere/inspector/scrolling, recovery, saved jobs, API failure handling and
scene-editability checks:

```powershell
./scripts/verify.ps1 -GodotExecutable '<path-to-godot-console.exe>'
```

Use `-PythonExecutable '<path-to-python.exe>'` when the validated Python is not
on PATH. The runner gives Godot a new temporary user profile and runs every
isolated `test_*.gd` suite. The separate `*_http.gd` journeys require an invented
fixture service and are not pointed at an existing user workspace.

The Godot command uses an absolute writable log path. This avoids a native Windows
Godot crash seen when a sandboxed process cannot create its default `user://logs`
file. The launch helper likewise writes Godot's log under
`%LOCALAPPDATA%\Wisp\rapid-epub-slice\logs`. This does not indicate a Wisp or
GDScript failure.

Also review the restored screens visually against the original scene, test the
music and reduced-motion controls, and navigate away from and back to an edited
poem. Functional checks do not substitute for my visual approval.

## Data and security boundary

- Imported books, extracted paragraphs, embeddings, model files, private paths,
  poems, and result passages must never be committed.
- The source development engine stores its local slice data outside the repository at
  `%LOCALAPPDATA%\Wisp\rapid-epub-slice`. This is not a disposable cache: it can
  contain indexed books, embeddings, exact retrieved-passage snapshots, source
  paths retained for unfinished EPUB review, named projects, saved sessions,
  poems, and append-only revisions. Deleting it permanently removes that local
  work. Back it up before any manual removal. The candidate's Workspace tools
  can create and verify a backup, open a portable backup file, and restore into
  a new folder. The engine rejects overrides inside a Git
  worktree, even when the target happens to be ignored.
- Source paths and retrieved passage text needed to restore a saved local session
  are stored only in that external local data directory. They are not written to
  service access logs or committed to Git.
- Source-mode startup uses an unauthenticated, fixed-port development API bound
  only to `127.0.0.1`. The packaged app instead supervises its own authenticated
  engine on a random local port and validates compatibility before opening
  canonical stores. Its default root is `%LOCALAPPDATA%/Wisp/workspace`.
  Never point the development service at a running candidate workspace.
- DRM bypass, fixed-layout/image-only EPUBs, arbitrary embedding-model
  configuration and public redistribution remain outside this candidate.
  Private packaging, recovery and backup verification do not certify every
  broader production or release requirement.
- Tests generate small invented EPUBs at runtime; no supplied book is a fixture.

See `engine/README.md` and `godot/README.md` for component details.

The [Research guide](RESEARCH.md) covers the integrated interactive suite,
configured Nomic/mxbai comparisons, saved experiments, composition trail and
frozen print figures. This extends the slice from the verified #78 implementation
while preserving the existing composition/catalog/publishing flows.
