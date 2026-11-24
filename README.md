# Speculate

**Speculate** is a local-first studio for exploring how embedding models connect texts, composing with the language they retrieve, and publishing that work. It began as **Wisp — What's in a Sci-Fi Poem?** Existing Wisp package, API and saved-data identifiers remain compatible.

Speculate preserves the structure of a composition, makes individual word occurrences selectable, and offers replacement candidates derived from traceable source texts. The user chooses the corpus, semantic probe, word, and replacement. Science-fiction poetry motivates the project; books, probes and compositions may explore other subjects and forms.

## Project status

Speculate is in pre-release development. The repository contains the original Godot 4.3 proof of concept, approved specifications, and an integrated [Godot/Python application](spikes/rapid_epub_slice/README.md) for source-grounded composition, interactive research and connected library/publishing workflows. The private Windows candidate adds a bundled authenticated engine, editable scenes, recovery drafts, saved wordbanks, durable processing and portable backup recovery. Its review is tracked in [issue #86](https://github.com/abhikhasnain1/wisp/issues/86). The original prototype and its hand-authored vocabulary remain a reference, rather than research data.

The browse-first extension opens a prepared project's full passage map with optional search and arithmetic on that stable map. It adds strict UTF-8 TXT and standard text-bearing PDF ingestion alongside EPUB, an extracted-text reader, saved passages and research-data export; see [issue #94](https://github.com/abhikhasnain1/wisp/issues/94) and [ADR-0022](docs/architecture-decisions/0022-browse-first-source-exploration.md). The publishing studio adds edition layouts and page previews; see [ADR-0024](docs/architecture-decisions/0024-publishing-studio-and-windows-release.md). The blue/white/navy exhibition interface and the visible Speculate name are tracked in [issue #114](https://github.com/abhikhasnain1/wisp/issues/114). Human acceptance, creator visual review and release qualification remain separate.

The application boundary consists of:

- A modular Godot desktop frontend for editing, interaction, project views, accessibility, and previews.
- A bundled local Python process, `wisp-engine`, for canonical persistence, corpus processing, Ollama integration, durable jobs, provenance, and publishing.
- A versioned, authenticated loopback HTTP/JSON contract between those processes.
- An external, user-installed Ollama service for embedding models.

Windows x86-64 is the first production target. The accepted first persistence and packaging baselines are SQLite plus immutable managed artifacts and a PyInstaller one-directory worker bundle.

## Checking and customizing the candidate

Extract the complete application folder (or run the installer) and open **Speculate.exe**. No Python
installation or PowerShell script is needed: the Python engine is bundled beside the app. New semantic
processing uses the separately installed local Ollama embedding model. The application stores work
outside its installation folder.

The app is Electron + React + TypeScript in `spikes/rapid_epub_slice/desktop/`, with the Python engine in
`spikes/rapid_epub_slice/engine/`. Use the [source and startup guide](spikes/rapid_epub_slice/README.md),
the in-app Wiki, the [release notes](docs/RELEASE_NOTES.md) and the
[Windows packaging guide](packaging/windows/README.md) for development and verification. The original
Godot prototype at the repository root is kept as the reference experiment.

The candidate is a private evaluation build. Signing and public-distribution reviews remain separate.

## Source of truth

Speculate separates product truth, architecture truth, execution status and implementation evidence.

| Question | Authority |
|---|---|
| What is Speculate and what must it do? | This README, the in-app Wiki and the [release notes](docs/RELEASE_NOTES.md) |
| How must it be built? | The [engine contract](docs/domain-spec.md) and accepted [ADRs](docs/architecture-decisions/) |
| What is being worked on now and what comes next? | The **Wisp Delivery** GitHub Project, milestones, issues, and dependency relationships |
| What is actually implemented? | The default branch, contracts, tests, packaged smoke results, and releases |

My latest explicit decision as the project's author has the highest authority. An issue, pull request, code comment, or implementation shortcut cannot silently replace a confirmed product requirement or approved technical decision. When a decision changes, update the canonical document or record the required ADR in the same change.

Do not maintain a parallel manual status document. The GitHub Project is the live execution-status view.

The Project's saved views are **All work**, **Current M0**, **Triage**, **Ready queue**, **Blocked**, **Roadmap**, **Decisions**, and **Workstream health**. GitHub does not expose a supported mutation for enabling its built-in Project workflows, so a browser-authenticated owner must enable **Item closed → Done**, **Pull request merged → Done**, and **Auto-add to project** for this repository under **Project → Workflows**.

## Product flow

The **Explore** route opens a prepared project's map before any query. Search and
arithmetic are optional layers on the same map. The existing composition direction
remains available alongside it:

1. Add EPUB, strict UTF-8 TXT or ordinary text-bearing PDF sources the user is entitled to process and record their metadata.
2. Extract exact text and split it into paragraph chunks without silently truncating it.
3. Select an Ollama embedding model and create an immutable, reproducible embedding run.
4. Write a semantic probe such as “science fiction” or any user-defined word or phrase.
5. Choose a top-k count (the development slice supports 1–50) and retrieve separately within each eligible book or across the selected group as a whole.
6. Extract individual word occurrences, classify them by part of speech, and retain their provenance.
7. Write or paste a poem, preserve its whitespace and Unicode exactly, and deliberately replace selected word occurrences with corpus-grounded candidates.
8. Save versions and creative sessions, organize poems and research objects, and publish a session collection as a designed zine.

## Architectural boundaries

These boundaries are approved and non-negotiable unless I explicitly reopen them:

- Godot owns presentation and immediate creative interaction.
- Python is the sole writer of canonical projects, books, poems, runs, jobs, provenance, and artifacts.
- Godot never opens the Python-owned SQLite database or vector artifacts.
- Only Python communicates with Ollama.
- Long-running ingestion, embedding, retrieval, NLP, and publishing work is durable and never blocks the editor.
- Source books, original poems, successful derived runs, and provenance are never silently overwritten.
- Every displayed replacement remains traceable to exact source and processing versions.

Read the engine contract and the ADRs before changing application structure, IPC, persistence, jobs, packaging, or build tooling.

## Repository direction

The prototype remains at the root until it is reproducibly preserved. The target organization is:

```text
godot/       Godot frontend, UI, assets, and temporary legacy adapter
engine/      Python wisp-engine, migrations, resources, and tests
contracts/   OpenAPI, protocol metadata, schemas, and golden fixtures
packaging/   Platform assembly and distribution metadata
tests/       Cross-process, end-to-end, and packaged-build tests
docs/        Architecture decisions and supporting documentation
```

Do not move or delete the prototype merely to match this layout. That work belongs to a tracked issue and must preserve a reproducible reference.

## Privacy, copyright, and repository data

Wisp is local-first. Imported books, poems, embeddings, vector indexes, databases, exports, backups, diagnostic bundles, Ollama models, credentials, and other user or runtime data must not be committed.

Only synthetic, invented, or verified redistributable fixtures belong in the repository. Do not add copyrighted books or third-party poems without explicit redistribution rights. Do not infer an author's race, gender, or origin; identity metadata must remain sourced, qualified, correctable, and non-causal.

See [`SECURITY.md`](SECURITY.md) for responsible reporting and [`CONTRIBUTING.md`](CONTRIBUTING.md) for the full contribution contract.

## Contributing

Work starts from a GitHub issue that states its authority, scope, acceptance criteria, dependencies, and evidence plan. Pull requests link the issue, preserve the Godot/Python boundary, and include tests or other proportionate verification.

The detailed workflow, Definition of Ready, Definition of Done, branch conventions, ADR process, and data-safety rules are in [`CONTRIBUTING.md`](CONTRIBUTING.md).

## License and asset status

No project-wide software license is declared yet. The repository contains prototype assets with differing or incompletely audited terms. Do not assume that the absence of a license grants permission to copy, redistribute, or reuse the code or assets. Asset attribution and redistribution must be audited before a public release.
