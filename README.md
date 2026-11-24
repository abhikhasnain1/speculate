# Speculate

Speculate is a desktop app for making new writing out of old texts. You bring in books and poems; it reads them into a
searchable map of meaning; you use that map to find passages, rework your own poems with words drawn from the sources,
and lay the result out as a small printed zine. Everything runs on your computer and nothing is uploaded.

- **Read across a library.** Import EPUB, PDF, Word, Markdown and plain-text sources, preview what will be read, and
  embed them into databases so passages can be compared by meaning rather than by wording.
- **Observe.** Ask a question in your own words and see the matching passages on a map (3D, or a Positions chart along
  each source). Find regions, outliers, bridges and the words that carry a theme; save a set of passages as a group.
- **Compose.** Rework a poem by swapping its words for same-part-of-speech words taken from a group, optionally leaning
  the swaps toward a theme. Every swap remembers the passage it came from.
- **Zines.** Lay the poems, their source passages and pictures out on a freeform canvas (single colour or riso inks)
  and export a print-ready PDF.
- **Projects.** Keep a set of texts, databases, groups, poems and zines together and move it between computers as one
  `.speculate` file. A sample project, *What's in a Sci-Fi Poem* (21 public-domain science fiction books, 36 poems,
  five zines), opens from the Welcome screen.

Speculate is local-first. Source files are referenced in place, never changed. Embeddings are made by a local
[Ollama](https://ollama.com) model (`nomic-embed-text` by default); reading, composing and laying out zines work without
it.

## Status

Version **1.0.0**, Windows x86-64. See the [release notes](docs/RELEASE_NOTES.md). The Windows package is an unsigned zip
and NSIS installer containing `Speculate.exe` with the Python engine beside it; the NSIS installer's install, upgrade and
uninstall cycle has not been run on a clean machine (see [packaging/windows/README.md](packaging/windows/README.md)).
The project has no source-code licence yet, so no open-source grant should be inferred from the repository.

## Run from source

Prerequisites: Windows, Node 24, Python 3.11 or newer, and, only to embed new databases, a running Ollama with an
embedding model.

```powershell
# the engine
Push-Location engine
python -m pip install -e ".[test]"
python -m spacy download en_core_web_sm
Pop-Location
ollama pull nomic-embed-text        # only needed to embed new databases

# the app
Push-Location desktop
npm ci
Pop-Location
```

1. Start the engine in one terminal (a development service on `127.0.0.1:8765`): `scripts\start_engine.ps1`
2. Start the app in a second: `cd desktop; npm run dev`
3. For design work without an engine or Ollama (invented content, in memory): `npm run dev:mock`

If PowerShell refuses scripts, run them as `powershell -NoProfile -ExecutionPolicy Bypass -File <script>`.
[desktop/README.md](desktop/README.md) lists every npm command and environment variable.

## Test

One command checks the app and the engine and exits non-zero on any failure: `npm ci`, typecheck, lint, the licence
audit, Vitest (unit, component, mock contract), the contract suite against a real engine, Playwright end-to-end tests
(Electron windows are hidden) and the engine's pytest suite. No step needs Ollama or the network apart from `npm ci`.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\verify_desktop.ps1 -PythonExecutable <path-to-python.exe>
```

It takes about an hour. [scripts/VERIFYING.md](scripts/VERIFYING.md) describes the steps, running several checkouts side
by side and the opt-in checks (real Ollama, packaged build, dependency advisories).

## Build the Windows package

From the repository root, with Node 24 and a Python 3.12 build environment that has PyInstaller and exactly the pins in
[packaging/windows/constraints.txt](packaging/windows/constraints.txt) (and no system site-packages):

```powershell
& $BuildPython packaging\windows\build_candidate.py --output <folder outside the repository> `
  --build-id <build-id> --release-version 1.0.0.0
```

The build freezes the engine, audits it for copyleft licences, builds the app with electron-builder, generates the
licence notices, verifies the package and runs the engine and release smoke tests. To ship the sample project, put the
`.speculate` file in `desktop/sample/` first (it is too large for Git; see [desktop/sample/README.md](desktop/sample/README.md)).
Details are in [packaging/windows/README.md](packaging/windows/README.md).

## Where data lives

Speculate keeps its library in one folder, `%LOCALAPPDATA%\Speculate\data-v2` (set `SPECULATE_DATA_ROOT` before starting the
engine to use another): the SQLite database, vector files, zine images and exports. Logs are in
`%LOCALAPPDATA%\Speculate\logs`. **Settings, Data** shows the folder, backs it up to a `.zip` and restores it. Keep
this data, imported books and your own poems out of Git; the repository ignores the usual places.

## Repository layout

| Folder | Contents |
|---|---|
| `desktop/` | The app: Electron, React and TypeScript, with its fonts, icons, sounds, in-app Wiki (`src/features/wiki/articles/`) and tests |
| `engine/` | The local Python engine (FastAPI). The package is `wisp_slice` and the executable `wisp-engine`; the app uses the `/v2` API in `wisp_slice/v2/` |
| `scripts/` | `verify_desktop.ps1`, `start_engine.ps1`, [VERIFYING.md](scripts/VERIFYING.md), CI checks (`ci/`) and the GitHub setup script (`github/`) |
| `packaging/windows/` | The Windows build, licence notice generation and smoke tests |
| `contracts/` | The engine's machine-readable launch and API contracts, checked by the engine tests and CI |
| `docs/` | [Engine contract](docs/domain-spec.md), [project file format](docs/project-archive-format.md), [effects how-to](docs/effects-howto.md), [release notes](docs/RELEASE_NOTES.md), and the committed screenshots and icon sources under `design/` |

## Licences and notices

Every bundled asset (fonts, sounds, icons, pictures) is recorded in [ASSET_LICENSES.yml](ASSET_LICENSES.yml), with
attribution in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and the rules in [LICENSES/README.md](LICENSES/README.md).
The packaged app carries generated notices for its npm and Python packages (Settings, About). Security reports go
through [SECURITY.md](SECURITY.md); contributions follow [CONTRIBUTING.md](CONTRIBUTING.md).
