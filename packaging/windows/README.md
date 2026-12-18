# Speculate Windows packaging (Electron)

The package is an Electron app (`Speculate.exe`) with the frozen Python engine beside it, built as an unsigned zip and an
NSIS installer by electron-builder. Signing, if wanted, goes through electron-builder's own settings (`CSC_LINK`,
`CSC_KEY_PASSWORD`; `build_candidate.py` clears them so builds stay unsigned).

Build (Node 24 + the build venv with PyInstaller; output must be outside every Git worktree):

```powershell
& $BuildPython packaging/windows/build_candidate.py --output <folder outside the repository>\speculate-release-<yyyymmdd>-01 `
  --build-id speculate-release-<yyyymmdd>-01 [--release-version 1.0.0.0] [--engine-dist <frozen dir>] [--skip-smokes]
```

Steps: freeze engine (PyInstaller) -> copyleft audit of the frozen engine (fails on GPL/AGPL such as PyMuPDF) -> copy
`desktop/` to `<output>/desktop-build` and `npm ci --prefer-offline` there (the checkout's `node_modules` is never
deleted) -> `npm run build` with `SPECULATE_STRIP_MOCK=1` (MSW removed from `main.cjs`) -> generated notices ->
`<output>/stage` (engine, licenses, START_HERE, `notices.json`, `speculate-build.json` with sha256 of every file) ->
electron-builder (`desktop/electron-builder.yml`: win-unpacked, zip, NSIS; unsigned) ->
verification of win-unpacked and the extracted zip -> `release-manifest.json` (hashes) -> `smoke_engine.py` and
`smoke_release.py` (given `--node-modules <output>/desktop-build/node_modules`, so a checkout without `npm ci` still builds and smokes).

Layout: `engine/`, `licenses/`, `START_HERE.txt` and `speculate-build.json` sit beside `Speculate.exe` (the supervisor reads
them from the executable's folder; they are electron-builder `extraFiles`). `resources/notices.json` holds the generated
licence notices (format in `generate_notices.py`: `components[]` with name, version, license, ecosystem, url, text_id;
`texts{}` by id). Settings -> About shows them through the engine: `GET /v2/notices` reads
`<install>/resources/notices.json` (found relative to `engine/wisp-engine.exe`, or via `SPECULATE_NOTICES_FILE`), so the
renderer needs no extra IPC.

The sample project behind Welcome's **Open the sample** is `desktop/sample/whats-in-a-sci-fi-poem.speculate`
(a `.speculate` archive; see that folder's README). `build_candidate.py` copies the whole `desktop/` folder, and
`electron-builder.yml` (`extraResources`) puts `sample/*.speculate` at `<install>/resources/sample/`, where the app finds it
with `process.resourcesPath` (a source run reads `desktop/sample/`; `SPECULATE_SAMPLE_DIR` overrides the folder). Without the
file the build works and the Welcome card says the sample is not included.

`smoke_release.py --app <Speculate.exe>` launches hidden (`SPECULATE_HIDDEN=1`) through Playwright `_electron` (driver:
`smoke_release_driver.mjs`) in an invented profile, waits for the engine, quits, then checks schemas, workspace-lock
release, no surviving engine and a clean runtime log (strict `ERROR` check). Playwright is resolved from
`--node-modules <dir>` when given, else from the checkout's `desktop/node_modules`; if neither has `@playwright/test` the
smoke fails with a message naming both places.


## Build environment

You need Python 3.12 with PyInstaller 6.22.2, Node 24, and the engine's dependencies including `en_core_web_sm`.

Use a dedicated build venv created without `--system-site-packages` that holds exactly the pins in `constraints.txt`
and nothing else.

To rebuild it:
1. Create the venv: `python -m venv <dir>`.
2. Install every pin in `constraints.txt` except `en-core-web-sm`: `pip install -r <pins> -c constraints.txt`.
3. Install `en_core_web_sm-3.8.0-py3-none-any.whl` from the explosion/spacy-models GitHub release (MIT) with
   `--no-deps`.

Never let it see the system site-packages. The system Python there has PyMuPDF (AGPL). The copyleft audit fails the
build if PyMuPDF leaks in. GPL with the GCC Runtime Library Exception (SciPy's bundled runtime) is allowed.

Keep build output outside every Git worktree.
The engine receipt ties a reused freeze (`--engine-dist`) to the build id, the engine sources and resources, and
the dependency set.

## Checks

```powershell
# the frozen engine: authenticated start, /v2 health, a created text, schema, shutdown (omit --engine for source mode)
& $BuildPython packaging/windows/smoke_engine.py --engine <...>\win-unpacked\engine\wisp-engine.exe
# the delivered app: launches hidden in an invented profile, checks the engine, quits, checks locks and the log
& $BuildPython packaging/windows/smoke_release.py --app <...>\win-unpacked\Speculate.exe
# dependency advisories (sends public package names and versions to PyPI)
& $BuildPython packaging/windows/audit_dependencies.py --output <report.json>
```

## Fonts

The engine draws legacy zine PDFs and riso plates with reportlab, which cannot embed variable fonts, so it instances
Inter in memory (fontTools) from `engine/wisp_slice/resources/fonts/inter/` (`Inter-Variable.ttf`,
`Inter-Italic-Variable.ttf`, `OFL-Inter.txt`). `engine.spec` bundles the whole `wisp_slice/resources` tree and the engine
receipt hashes it, so a changed font invalidates a reused freeze. The desktop UI uses the woff2 copies in
`desktop/assets/fonts`.

## Files in this folder

| File | Role |
|---|---|
| `build_candidate.py` | The whole build (see above) |
| `engine.spec`, `engine_entry.py` | PyInstaller spec and entry for `wisp-engine.exe` |
| `generate_notices.py` | Builds `notices.json` and validates it |
| `release_support.py` | Package inventory checks (`--package <folder>` verifies a win-unpacked folder), version resource |
| `smoke_engine.py`, `smoke_release.py` (+ `.mjs` driver) | The two smokes |
| `audit_dependencies.py` | PyPI advisory check |
| `constraints.txt` | Tested dependency versions (`pip -c`) |
| `notices/` | Hand-kept notices bundled with the package |

## Clean-machine install test

`clean_install/` runs the installer on a fresh Windows in Windows Sandbox (networking off). It installs the previous
release, checks that it starts its engine on loopback and quits cleanly, upgrades to the new installer, checks the same
again and that user data survived, then uninstalls and checks that the Start menu entry is gone and the user data kept.

1. Put `Speculate-Setup-<new>.exe` (and `Speculate-Setup-1.0.0.exe` for the upgrade step) in a folder.
2. `powershell -File packaging\windows\clean_install\make_sandbox_config.ps1 -Installers <folder> -Results <folder> -Config <file.wsb>`
3. Open the `.wsb` file. When `results\progress.txt` ends with `DONE`, read `result.json` and close the Sandbox window.

1.1.0 passed all 24 checks this way (upgrade from 1.0.0).

## Not covered

The build is unsigned, so Windows SmartScreen warns on first run; there is no auto-update.
