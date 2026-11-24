# Research in the Wisp development slice

Open **RESEARCH** from the top navigation. Your writing, selected words and active
candidate pool stay in place. Choose a saved embedding collection or the current
writing collection, enter one exact probe per line, select top-k per book or
combined group, then **RUN EXPERIMENT**. The initial house/occupants probes are
invented prompts to edit, not findings about a model.

## Connected views

| View | Read it as | Interaction |
|---|---|---|
| Two-query compass | Passage cosine similarity to each of two independently editable probes, within one model | Choose X/Y queries; inspect points near the diagonal or away from it |
| Query variation heatmap | Actual scores for every displayed passage/query pair, with unavailable cells distinct from zero | Page columns; sort by reference-model rank while retaining passage identity across model switches |
| Book relevance ribbon | Every passage's score in source reading order; large books use labeled contiguous min/mean/max bins | Select a bin's representative passage and read its exact section/context |
| Passage constellation | Fixed sampled PCA coordinates of actual embedded chunks | 2D pan/zoom; optional 3D orbit/depth picking; metadata color legend and fixed-coordinate dimming |
| Model disagreement | Ranks recomputed on the exact source passages shared by two independently embedded runs | Inspect linked rank pairs, shared results and overlap at the chosen k |
| Context telescope | Measured sentence, parent paragraph and adjacent-paragraph versions against a fixed probe/reference set | Choose a passage/sentence, expand, inspect exact boundaries and source neighbors |
| Composition trail | Machine retrieval, observed NLP evidence and human choice attached to a composition occurrence | Inspect current choices or saved poem history; legacy query history can be unavailable |

Click a mark or focus the plot and use Left/Right, Home or End to select passages.
Wheel or +/- zoom; right-drag pans; R resets. In 3D, left-drag or W/A/S/D orbits.
The inspector retrieves exact frozen source text and scores on demand. Original
vector neighbors cover every eligible passage; projected neighbors cover the
displayed sample in the selected 2D/3D coordinates. These different scopes are
shown explicitly. Coordinates are approximations, not literal semantic axes.

Display filters dim fixed points without changing vectors or eligibility. An
explicit new experiment changes collection/projection membership. Queries can
both score highly: the compass is not a forced opposition or probability chart.
An extracted word is source evidence from a passage, not a separately embedded
word vector. Authored metadata is not a causal explanation of style.

## Models and saved work

**MODEL SETTINGS + BUILD COMPARISON** lists configured local models with their
dimensions, task preparation and availability. The initial profiles are
`nomic-embed-text:latest` (768) and `mxbai-embed-large:latest` (1024). Nomic uses
its established document/query prefixes; mxbai uses its documented query-only
retrieval prompt. The engine verifies exact model digest and preparation.

Build a separate comparison index from the selected collection. This embeds
the identical retained chunks, preserving text boundaries and the original
indexes. It does not require re-importing the EPUB. The app never downloads
models automatically. A missing model is visibly unavailable; existing results
remain inspectable. Equal dimensions alone never make two indexes compatible.

Completed experiments are automatically frozen. **SAVE NAMED EXPERIMENT** creates
an immutable named copy; **REOPEN** restores its recorded settings and results.
Metadata and group edits cannot retroactively redefine saved membership. Source
text, scores and settings remain available offline. New embeddings require the
exact model; new vector-neighbor calculations require verified retained matrices.
Cached context/neighbor results can be reopened without those dependencies.

Every new composition search records an immutable retrieval ID on its candidates
and their source evidence. Saved occurrence choices retain that ID when another
probe is run. The trail verifies the selected candidate against its original
record. Legacy selections without that record display unavailable history.

## Print a figure with a poem

Select a view and enter a concise caption, then pin the figure to a zine draft.
Save the relevant poem revision before pinning a composition trail. In **ZINES**,
choose ordered poem revisions and figure pins, save the edition, then render.
Python renders the frozen data as vector artwork; it does not capture the window.
Print sampling and full-extent camera policy are recorded rather than pretending
the PDF reproduces an arbitrary screen viewport.

Poem-only editions keep the Signal v2 template. Figure editions use the separate
research v3 template. Old v1/v2 editions remain immutable and reproducible;
both reader and imposed booklet retain the poem's saved occurrence colors and
lineation. The private manifest contains source/probe/provenance data and is not
intended to be shared by default. A failed render keeps the saved definition for
retry; it does not overwrite an old export.

## Bounds and cancellation

An analysis supports 32 indexes per model, up to 50,000 passages and 256 MiB of
vectors per model, 12 probes of at most 500 characters, and k from 1 through 50.
Every eligible passage is scored. The display uses at most 2,000 sampled points
(800 initially), with PCA fitted to at most 384 fixed points. Source-order ribbon
bins include all passages. A compact response is capped at 8 MiB, a persisted
experiment at 128 MiB; exact passage pages contain at most 100 entries. Large
selections receive an actionable limit instead of silent truncation.

One shared worker accepts up to four pending jobs and retains 32 recent jobs in
memory. Job records, attempts and completed snapshots also persist in the private
workspace. After restart, unfinished jobs are marked interrupted; an explicit retry
creates a new attempt after verifying the saved inputs. Retry may reuse verified
completed artifacts, but does not resume a partial computation. Cancel and
new-input generations prevent obsolete results replacing newer work. Cancellation
takes effect between bounded steps: an in-flight Ollama request or SVD completes
first. PCA is the implemented projection; a nonlinear dependency is deferred
pending a demonstrated benefit and qualification.

Measured synthetic checks on the development Windows host, with two probes,
768 dimensions, 800 plotted passages and a 384-passage PCA fit:

| Invented corpus | First run | Reused projection | Original-vector neighbors | Compact payload |
|---|---:|---:|---:|---:|
| 1 index, 10,000 passages | 0.657 s | 0.525 s | 0.279 s | 487,375 bytes |
| 32 indexes, 1,000 passages each | 2.543 s | 1.964 s | 0.967 s | 1,226,538 bytes |

The 32-index process peaked at 388.4 MiB working set, including Python, imports
and fixture construction. These are local synthetic measurements, not promised
latency for real Ollama embedding calls or another machine. A separate live Nomic
smoke used three invented passages and two probes; no second local embedding
model was installed, so two-model end-to-end tests use distinct fake providers.

Private `experiments/` and `retrievals.sqlite3` are additive. Existing catalogs
are not migrated or reset. Keep all research/corpus stores outside Git, including
tests. Use a separate temporary root, never the normal library, for fixtures.

## API

The source-mode server uses the development-only loopback boundary. In the
packaged Windows candidate, these routes require the owned engine's bearer token
and successful workspace initialization. Data operations share its maintenance
gate; read-only job polling remains available during backup capture.

| Route | Result |
|---|---|
| `GET /v1/models` | Configured profiles and local availability |
| `POST /v1/models/index` | Cancellable job embedding exact retained chunks in a selected profile |
| `POST /v1/analysis/jobs` | Cancellable experiment job with collection, queries, mode/k and sample settings |
| `GET` / `DELETE /v1/analysis/jobs/{id}` | Progress/result or cooperative cancellation |
| `GET /v1/experiments` | Bounded experiment catalog |
| `GET /v1/experiments/{id}` | Compact frozen experiment |
| `POST /v1/experiments/{id}/save` | Immutable named copy |
| `GET /v1/experiments/{id}/passages` | Bounded exact-text page |
| `GET /v1/experiments/{id}/passages/{passage_id}` | Linked exact source/metadata/scores |
| `GET .../passages/{passage_id}/neighbors` | Original-vector and 2D/3D sample neighbors |
| `POST .../passages/{passage_id}/context` | Cancellable exact context job |
| `POST /v1/experiments/{id}/figures` | Frozen server-resolved figure pin |
| `GET /v1/research/figures/{id}` | Immutable figure data/settings |
| `GET /v1/retrievals/{id}` | Original immutable composition retrieval |
| `POST /v1/composition/trail` | Verify a bounded page of current occurrence choices |
| `GET /v1/poems/{id}/trail` | Verify a saved revision's choices |

## Verification

Run the regular slice verification script after importing the Godot project once
in a fresh worktree; see the [candidate verification guide](scripts/VERIFYING.md)
for the pinned Windows CI and local commands. It uses isolated temporary Python
data and Godot profiles. Original soundtrack verification requires the real
existing Git LFS object, not its pointer. Use
log-safe launches; a pre-existing Windows CA-store diagnostic is separate from
script/parse/assertion failures.

From `engine/`, `python -m pytest -p no:cacheprovider` covers numerical and
persistence behavior alongside existing regression tests. Run
`python -m tests.benchmark_analysis` for an invented corpus benchmark. The
research Godot tests and synthetic HTTP journey exercise the real client/server
boundary. `python -m tests.research_publication_proof --output-root <new-external-temporary-directory>`
generates invented proof artifacts; render every reader/imposed page for
visual inspection. Repository audit and contract scripts remain required.

For the real HTTP research journey, start this invented-fixture server from
`engine/` in a separate terminal:

```powershell
$wispFixtureRoot = Join-Path ([IO.Path]::GetTempPath()) ('WispResearchHttp-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $wispFixtureRoot
python tests/fixture_service.py --data-dir $wispFixtureRoot --seed-library --port 18767
```

From `godot/`, run the following, substituting the installed Godot console binary;
stop the fixture server with Ctrl+C when the journey finishes:

```powershell
& '<Godot-console.exe>' --headless --audio-driver Dummy --path . --log-file "$PWD/.godot/research-http.log" --script res://tests/test_research_http.gd
```

To reproduce the visual checks, launch `test_research_workspace.gd` using the same
options without `--headless`, adding `-- --capture`. Its invented plots are saved
under `.godot/research-visual-{800,1180,3440}/` and stay outside Git.

At the verified #78 base, the current run passed 199 Python tests, eleven Godot
regressions and main smoke; audit had zero warnings. Final review evidence
belongs in the linked PR/issue, which remains open for creator hands-on review.
No automated check claims creator visual acceptance or absence of all bugs.

See [ADR-0020](../../docs/architecture-decisions/0020-bounded-research-experiments.md)
and the live [suite issue](https://github.com/abhikhasnain1/wisp/issues/79).
