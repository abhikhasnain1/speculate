# Contributing to Speculate

Speculate works with other people's books and with private poems, so contributions must keep user work, exact text and
source provenance intact, and must keep data and copyrighted texts out of the repository.

## Licence of contributions

By contributing you agree that your code is licensed under the project's [GPL-3.0-or-later](LICENSE) and your
non-code material (icons, sounds, docs, pictures) under [CC BY 4.0](LICENSES/CC-BY-4.0.txt), as [NOTICE](NOTICE)
describes.

## Before you start

- Read the [README](README.md) for what the app does and how the repository is laid out, and the
  [release notes](docs/RELEASE_NOTES.md) for what the current version contains.
- Read the [engine contract](docs/domain-spec.md) before changing the API between the app and the engine, persistence,
  background jobs or packaging. The [project file format](docs/project-archive-format.md) and the
  [effects how-to](docs/effects-howto.md) cover those two areas.
- The in-app Wiki (`desktop/src/features/wiki/articles/`) is the user documentation; change it with the feature.

## Branches and pull requests

1. Branch from the default branch with a short name such as `feat/lossless-span-map`, `fix/worker-shutdown` or
   `docs/readme-layout`. Do not push to the default branch directly.
2. Keep a branch to one change. Do not mix refactors into a behaviour change.
3. Open the pull request with the template filled in: what changed, how you checked it and any data, security or
   licence effect. Draft pull requests are welcome while it is in progress.
4. Squash-merge once the checks pass and the change is reviewed.

## Running the checks

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\verify_desktop.ps1 -PythonExecutable <path-to-python.exe>
```

This is the same command CI runs (`.github/workflows/candidate-validate.yml`): `npm ci`, typecheck, lint, the licence
audit, unit, component and contract tests, end-to-end tests with hidden Electron windows, and the engine's pytest suite.
It needs neither Ollama nor the network (apart from `npm ci`); the embedder is a deterministic fake. For quick work run
the parts by hand (`npm run typecheck`, `npm run lint`, `npm test`, `python -m pytest -p no:cacheprovider --basetemp
<your own folder>`); [scripts/VERIFYING.md](scripts/VERIFYING.md) lists them and the opt-in checks (real Ollama, the
packaged build).

Two repository checks also run in CI: `scripts/ci/Test-Repository.ps1` (no data, books, models, secrets or untracked
assets in Git) and `scripts/ci/Test-Contracts.ps1` (the JSON contracts parse). A change to the API shape must update
`contracts/` and `docs/domain-spec.md` with it.

## Architecture rules

- The app (`desktop/`) owns presentation and immediate interaction. The engine (`engine/`) owns canonical data, corpus
  processing, Ollama calls, durable jobs and rendering of exports. They meet only through the authenticated loopback
  `/v2` API.
- Keep long work off the interface thread and make it recoverable after a crash or restart.
- Never mix embedding spaces, silently truncate a passage or overwrite a user's original text.
- Missing Ollama must not stop editing, composing or inspecting existing work.
- Do not rename `wisp_slice` or `wisp-engine`; saved data and imports depend on them.

## Data, texts and privacy

Never commit:

- Books or third-party poems without verified redistribution permission.
- User poems, projects, `.speculate` files, databases, backups, zines or exports (the sample project is kept out of Git
  on purpose).
- Embeddings, vector indexes, model files or Ollama storage.
- Tokens, credentials, local endpoints or diagnostic bundles.
- Logs containing poem or book text.

Tests use short invented text or verified public-domain text, designed for what is being tested. Do not paste an excerpt
of a published work in as convenient test data.

## Licences for new assets and dependencies

Before adding a font, image, sound, template, sample text or fixture, record its source, licence, required attribution
and permitted use in [ASSET_LICENSES.yml](ASSET_LICENSES.yml), add credit to
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and keep the licence text with it
(see [LICENSES/README.md](LICENSES/README.md)). `Test-Repository.ps1` fails for a tracked asset with no entry.

New npm packages must pass `npm run licenses`. New Python packages must be pinned in
`packaging/windows/constraints.txt`, must not pull in copyleft code (the build audits the frozen engine), and need a
manifest entry; the notices in the packaged app are generated from what is installed, so run the notice generation
(`packaging/windows/build_candidate.py`) to check.

## Review

Reviewers look first for data loss, provenance corruption, privacy exposure and rights problems, then for drift from the
engine contract, then for compatibility, migration and recovery behaviour, then for test quality and maintainability.
Work found along the way that is outside the change belongs in its own issue or pull request.
