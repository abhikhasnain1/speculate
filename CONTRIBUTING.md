# Contributing to Wisp

Wisp is both a creative instrument and a reproducible literary-research workspace. Contributions must preserve user authorship, exact text, provenance, and the approved application boundary—not merely make the current prototype appear to work.

## Start with the authorities

Before proposing or implementing work:

1. Read the [README](README.md) and the [release notes](docs/RELEASE_NOTES.md) for what Speculate does.
2. Read the [engine contract](docs/domain-spec.md) before changing application structure, process ownership, IPC, persistence, background jobs, packaging, or build tooling.
3. Read relevant accepted records in [`docs/architecture-decisions/`](docs/architecture-decisions/).
4. Locate or create the GitHub issue that represents the work and place it in the **Wisp Delivery** Project.

Authority descends in this order:

1. My latest explicit decision as the project's author.
2. Confirmed product intent in the README, the Wiki and the release notes.
3. Lossless preservation of user work and source provenance.
4. Approved technical decisions in the canonical documents.
5. Required implications and accepted baseline decisions.
6. Recommended defaults.
7. Current prototype behavior.

Code, issue discussion, and pull requests are implementation evidence; they do not silently redefine higher authorities.

## Work tracking

GitHub is the source of truth for execution status and next steps:

- The **Wisp Delivery** Project owns status, priority, workstream, size, and target slice.
- Milestones represent meaningful product increments.
- Parent issues describe epics; native sub-issues describe independently completable outcomes.
- Native blocked-by and blocking relationships express dependencies.
- Pull requests implement issues; they are not a second planning backlog.

Do not create a separate roadmap or status file that duplicates the Project. Update the issue or Project field when work changes state.

### Definition of Ready

An issue may enter **Ready** only when:

- Its observable outcome is clear.
- It cites the requirement IDs, canonical document sections, or ADRs that authorize it.
- In-scope and out-of-scope behavior are explicit.
- Acceptance criteria are testable.
- Godot, Python, contract, persistence, packaging, and provenance impacts are identified where relevant.
- Privacy, security, identity-metadata, copyright, and redistribution impacts have been considered.
- Dependencies and blocking decisions are linked.
- No unresolved decision of mine would materially change the implementation.
- Ownership is clear and the issue is no larger than the agreed `L` size; larger work must be decomposed.

### Definition of Done

An issue is **Done** only when:

- Every acceptance criterion passes.
- The implementing pull request is merged into the default branch.
- Automated tests, fixtures, screenshots, performance results, or packaged smoke evidence appropriate to the risk are linked.
- Contract, migration, compatibility, packaging, and recovery behavior is verified where affected.
- Canonical documentation and accepted ADRs are updated in the same change when behavior or decisions changed.
- Privacy, rights, asset-attribution, and logging checks pass.
- No incomplete artifact has been activated and no user or corpus data has been committed.
- Follow-up work discovered during implementation is represented by linked issues rather than hidden TODOs.

## Branch and pull-request workflow

1. Branch from the current default branch after confirming the issue is Ready.
2. Use a short, issue-linked branch name such as `feat/123-lossless-span-map`, `fix/456-worker-shutdown`, `docs/78-adr-vector-store`, or `spike/91-godot-textedit`.
3. Keep the branch focused on one issue or one tightly coupled sub-issue set.
4. Make reviewable commits and preserve unrelated user changes.
5. Open a pull request early when architectural feedback is useful; mark it draft until its acceptance evidence is ready.
6. Link the issue with `Closes #123` when merging the pull request should close it.
7. Complete the pull-request checklist and include exact verification commands and results.
8. Resolve review findings and obtain required checks and reviews.
9. Prefer squash merge for a concise default-branch history unless preserving individual commits materially helps a migration or audit.

Do not push directly to the protected default branch, force-push it, or bypass required checks. Do not combine speculative refactors with an outcome-focused change.

## Change-control rules

### Confirmed product requirements

Changing product meaning or removing a confirmed requirement requires my explicit approval and a matching update to the documentation. An issue vote or implementation preference is not sufficient.

### Approved technical decisions

Changing an **APPROVED** boundary requires my explicit approval. Record the result in the canonical documents and, when useful for the historical explanation, an ADR.

### Baseline technical decisions

Replacing a **BASELINE** requires:

1. Measured evidence or a concrete implementation blocker.
2. A proposed ADR that evaluates realistic alternatives.
3. A compatibility, migration, and rollback plan.
4. Updated contract and packaging tests where applicable.
5. Updates to the canonical documents when accepted behavior changes.

See [`docs/architecture-decisions/README.md`](docs/architecture-decisions/README.md) for the ADR lifecycle.

## Architectural contribution rules

- Keep Godot presentation and immediate creative interaction in the frontend.
- Keep canonical domain state, corpus processing, NLP, Ollama, vector, database, durable-job, and publication-rendering logic in `wisp-engine`.
- Cross the process boundary only through the versioned, authenticated local API and committed contracts.
- Do not make Godot read or write Python-owned SQLite or artifacts.
- Do not introduce synchronous long work on Godot's main thread.
- Preserve immutable run history and explicit activation pointers.
- Never mix incompatible embedding spaces or silently truncate paragraphs.
- Design degraded operation so missing Ollama does not prevent editing or inspection of historical work.

## Text, data, and privacy rules

Never commit:

- Imported books or third-party poems without verified redistribution permission.
- User poems, projects, databases, creative sessions, backups, zines, or exports.
- Extracted passages, embeddings, vector indexes, model files, or Ollama storage.
- Authentication tokens, credentials, local endpoints, handshake files, or diagnostic bundles.
- Routine logs containing poem text, book text, semantic probes, vectors, or secrets.

Tests must use minimal synthetic, invented, or verified public-domain fixtures. Fixtures that exercise Unicode or layout should be designed for that purpose rather than copied from a convenient published work.

Author identity metadata must have a source and allow multiple, uncertain, historical, and corrected assertions. Never infer race, gender, or origin from an author's prose, appearance, name, or model output. Never present identity categories as causes of literary style.

Before adding any font, image, audio, template, sample text, or corpus fixture, record its source, license, required attribution, permitted modifications, and redistribution status.

## Verification expectations

Match verification to risk. Relevant changes should cover some or all of:

- Lossless round-tripping of blank lines, indentation, tabs, repeated spaces, punctuation, combining marks, emoji, and complex scripts.
- Stable token/span identity, keyboard activation, replacement, revert, and original recovery.
- API schema and golden-fixture compatibility across Godot and Python.
- Database migrations, idempotency, artifact checksums, interruption, retry, cancellation, and recovery.
- Model-space compatibility, top-five/top-ten per-book retrieval, and provenance traversal.
- Local API authentication, host/origin rejection, body and pagination limits, and owned-process shutdown.
- Frozen-worker, packaged-application, upgrade, rollback, uninstall, and clean-machine smoke tests.
- Zine overflow, lineation, deterministic rendering, and export recovery.

Continuous integration must not require a live Ollama service. Use the deterministic fake embedding provider described by the architecture for routine tests, and label separately any manual test that depends on locally installed models.

## Review priorities

Reviewers should evaluate, in order:

1. Data loss, provenance corruption, privacy exposure, rights violations, and security regressions.
2. Drift from confirmed requirements or approved boundaries.
3. Contract, migration, compatibility, packaging, and crash-recovery behavior.
4. Accessibility and exact poem fidelity.
5. Test quality, maintainability, performance, and user experience.

When a review identifies work outside the issue's scope, create a linked follow-up issue unless the finding blocks correctness or safety.
