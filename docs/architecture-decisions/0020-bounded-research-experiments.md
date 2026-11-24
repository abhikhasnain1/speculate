# ADR-0020: Bounded research experiments in the development slice

Status: Proposed — implemented for review in the development slice; production qualification remains open.

Date: 2026-09-05

## Context and authority

I requested an integrated interactive visualization suite built from
issue #78's implementation at `9238b65e4638189a80502bb73d39b856e1c13f9e`.
Issue #79 and sub-issues #80–84 govern the work. Product specification §8.15 records its product
authority. The source commit is an explicit exception to CONTRIBUTING's generic
default-branch starting rule. PR #75 and issues #77/#78 retain their own review.

The research object is observable behavior of a particular embedding model,
under recorded questions and collection choices. Corpus, probes and compositions
need not be science fiction or poetry. Wisp's name and original visual identity
remain. No model behavior is presented as an established literary finding.

## Decision under review

Retain Godot presentation, Python canonical state, exact normalized NumPy
matrices, SQLite catalogs, and the existing development loopback service. Add a
separate Research controller and single canvas chart. No vector data or database
is read by Godot. Research never changes the composition's active candidate pool.

Reuse one frozen experiment for compass, heatmap, source-order ribbons, PCA,
rank disagreement, exact context expansion and source inspection. A passage ID
hashes source bytes, section/parent identity, offsets and exact text independently
of model-specific cache IDs. Freeze selected index checksums, resolved membership,
metadata versions, model/task configuration, exact queries, ranks, full source
evidence and projection settings. Full text is fetched on selection or in bounded
pages; no vectors are shipped to the client.

Add checksummed immutable version-1 documents under private `experiments/` and a
lazy version-1 `retrievals.sqlite3`. This does not migrate, rewrite or delete the
existing workspace/library databases or vector caches. A named experiment is an
immutable copy. Contexts and figure pins are separate immutable records. Future
retrieval candidates carry their immutable retrieval ID through saved occurrence
choices. The trail verifies candidates against that record. Legacy or mismatched
choices have unavailable query history; the latest probe is never substituted.

Configured local profiles initially cover Nomic (768 dimensions, established
document/query prefixes) and mxbai (1024 dimensions, query-only retrieval prompt).
Record digest, dimensions and task preparation. Preserve original Nomic cache
identity; normalize its documented omitted legacy configuration only when
checking compatibility. Re-embedding copies exact existing chunks into an
independent index, including when the source EPUB is unavailable. Never mix
spaces or infer correspondence from dimensions. Missing models fail visibly;
there is no automatic pull or download.

Every eligible passage receives an actual score for each query. Per-book and
combined top-k remain distinct. A fixed source-balanced sample bounds plotted
points; unsampled passages remain in full ranking and source-order ribbon bins.
PCA uses reduced NumPy SVD, deterministic sample membership and sign convention,
and caches exact inputs/settings. Metadata display filters dim fixed coordinates.
Coordinates have no literal semantic-axis interpretation; original-vector
neighbors and projected sample neighbors expose distortion. Model comparison
matches exact shared passages, recomputes ranks on that common universe and
reports unmatched membership and overlap rather than raw-score differences.

Context versions use actual source boundaries: one sentence, its reconstructed
parent, and available adjacent paragraphs from the same section. Expanded text
discloses its inserted blank-line separators. Each real text is embedded with the
document task and measured against the same probe and fixed reference vectors.
No interpolation of text or independently fitted animated trajectories is used.

A lazy single-worker queue accepts at most four pending operations and retains
32 transient job records. Analysis, comparison indexing and context calls share
progress and cooperative cancellation. Cancellation is checked between bounded
steps; an in-flight local provider call or SVD is not preempted. The client has a
separate HTTP lane and generation checks. Editor interaction remains available.
Completed immutable results survive restart; pending work is explicitly transient
and must be rerun. This is not the production durable-job design.

Research figure editions pin a new `wisp-signal-research-v3` template. Python
freezes data/settings and draws vector figures independently of viewport size.
Poem-only definitions keep v2; existing v1/v2 definitions, files and checksums
are not changed. Reader and imposed output keep exact occurrence marks, licensed
font, lineation, overflow refusal and immutable failed-export retry semantics.
Captions and compact reproducibility notes belong on figures; detailed source
evidence remains in the private manifest.

## Explicit bounds

- 32 indexes per model; 50,000 passages and 256 MiB of vectors per analysis run.
- 12 exact probes of at most 500 characters; k from 1 to 50 in the chosen scope.
- At most 2,000 plotted points; PCA fits at most 384 fixed sampled passages.
- Bounded contiguous min/mean/max ribbon bins include all scored passages.
- 8 MiB compact response and 128 MiB frozen experiment document; passage pages
  contain at most 100 entries. Large selections fail with actionable limits.
- Comparison builds batch 32 texts, at most 100,000 passages per request.
- Context limits are 20,000 parent characters and 30,000 expanded characters.
- At most eight figure pins per edition; printed scatter samples are capped at
  512 points, with exact subset/settings recorded and sampling disclosed.

## Alternatives and consequences

PCA supplies a deterministic dependency-free baseline using existing NumPy.
Nonlinear projection is deferred: it adds another dependency, parameter/cache
surface and potential instability without being necessary for the requested
rank, source and distortion inspections. There is no promise of nonlinear maps.
CPU-projected 3D points on one Control avoid one scene node per passage while
retaining orbit, zoom, depth ordering and picking.

A new vector database would not improve these exact bounded semantics. A web
dashboard would duplicate the approved native client boundary. A full production
job system is outside this development slice; the explicit transient queue is
small enough to validate without implying crash-resumable computation.

Storage is retained private research work, not disposable cache. Saved text,
scores and figures can be inspected offline. Fresh embeddings require the exact
model; fresh vector-neighbor computations require verified retained matrices.
Previously cached results remain inspectable when those dependencies disappear.
No authored identity category is inferred or treated as a cause of prose style.

## Verification and rollback

Use invented EPUB/vector/composition fixtures in isolated external temporary
roots. Verify numerical ranks/ties, invalid vectors, model task preparation,
source alignment, cache keys, cancellation, tamper/version refusal, legacy
compatibility, offline reopening, Godot/HTTP interaction and PDF visual proofs.
The suite README records reproducible commands and measured evidence.

Keep the new research directory/database and existing catalogs intact when
switching binaries. Older slice builds do not inspect research records. Use a
separate copied data root for rollback experiments; do not clear normal storage
or rewrite historical publication definitions to change templates. Unknown
research schemas/templates fail explicitly. Production backup/recovery,
accessible-PDF qualification and my hands-on approval remain open.

## Primary references

- [NumPy reduced SVD](https://numpy.org/doc/stable/reference/generated/numpy.linalg.svd.html)
- [Godot 4.6 custom drawing](https://docs.godotengine.org/en/4.6/tutorials/2d/custom_drawing_in_2d.html)
- [Ollama Python embed API](https://github.com/ollama/ollama-python)
- [Nomic task instructions](https://huggingface.co/nomic-ai/nomic-embed-text-v1.5)
- [Mixedbread retrieval task instructions](https://huggingface.co/mixedbread-ai/mxbai-embed-large-v1)
