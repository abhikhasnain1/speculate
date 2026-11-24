# Verifying Speculate

One command checks the desktop app and its engine. It is what CI runs
(`.github/workflows/candidate-validate.yml`) and what a release needs to pass.

```powershell
powershell -ExecutionPolicy Bypass -File spikes/rapid_epub_slice/scripts/verify_desktop.ps1 `
  -PythonExecutable "F:\Files and Projects\Godot Projects\Speculate-builds\venv-build\Scripts\python.exe"
```

It runs, in order, and prints a summary table (exit code non-zero on any failure, full logs in the folder it prints):

1. `npm ci` (skip with `-SkipInstall`; `npm ci` deletes `node_modules`, so never run it while another process uses them)
   and the Electron binary setup.
2. Typecheck (`tsc -b`), lint (ESLint) and the licence audit (`npm run licenses`).
3. Vitest: unit, component and the contract suite against the mock.
4. `contract:real`: the same contract suite against the real `/v2` engine (fake embedder, temporary data root), plus a
   comparison of mock and engine response key sets.
5. Playwright end-to-end (mock mode plus real-engine journeys). The Electron window is always hidden
   (`SPECULATE_HIDDEN=1`); nothing appears on the desktop.
6. Visual tests, when `playwright.visual.config.ts` exists.
7. Engine pytest (the whole `engine/tests` tree), with its own `--basetemp`.

`-PortOffset <n>` (or `SPECULATE_TEST_PORT_OFFSET`) shifts every test port, see below. Test runs never rewrite the
committed screenshots, see below.

No step needs Ollama or the network (apart from `npm ci`). The embedder is a deterministic fake.

## Running parts by hand

```powershell
# desktop (from spikes/rapid_epub_slice/desktop)
npm run typecheck; npm run lint; npm test; npm run contract:real; npm run e2e
# engine (from spikes/rapid_epub_slice/engine)
& $Python -m pytest -p no:cacheprovider --basetemp "$env:TEMP\speculate-pytest"
```

**Always pass your own `--basetemp` to pytest** when anything else may be running tests at the same time (another
checkout, another terminal); two runs sharing the default temp folder delete each other's files. `verify_desktop.ps1`
already does this.

## Running in parallel (several checkouts)

Every port the desktop tests and dev scripts use (Vite 5191/5192/5188/..., the engine 8765, `npm run dev` 5173) is
derived from one variable, `SPECULATE_TEST_PORT_OFFSET` (integer, default 0), in `desktop/scripts/test-env.mjs`.
Give each concurrent run its own offset, at least 50 apart (for example 300, 600, 900), and keep it for the whole run:

```powershell
$env:SPECULATE_TEST_PORT_OFFSET = "300"; npx playwright test tests/e2e/shell/shell.spec.ts
# or the full run: verify_desktop.ps1 -PortOffset 300
```

Playwright still reuses an already running dev server, but only on the run's own (offset) port. When you stop, kill
only processes whose command line points into your own checkout.

## Screenshots

Specs write screenshots to `SPECULATE_SHOTS_DIR` when set, otherwise to a scratch folder in the OS temp dir
(`speculate-shots-<offset>`; the path is printed once per run). They write into the tracked
`docs/design/release-polish/shots` only with `SPECULATE_UPDATE_SHOTS=1`, which `npm run shots:update` sets (it builds,
then runs the screenshot specs). No spec compares against a committed image, and `verify_desktop.ps1` never updates them.

## Reviewing a screen

`npm run screens -- [--overlaps] <route> [<route>...]` starts the mock-mode renderer headless on the offset port, opens
each hash route (e.g. `/observe/edb_mock0011`, `/zines/<id>`) at 1440x900 and 1100x720 in light and night, waits for it
to settle and prints the PNG paths (under `<shots dir>/screens`). `--overlaps` also runs the e2e overlap report on each
screen and prints the problems. Open the images to look at them. Needs Node 22.18+ (it imports the TypeScript harness).

## Opt-in checks (not in the one-command run)

- **Real Ollama:** `SPECULATE_REAL_OLLAMA=1 python -m pytest tests/v2/test_real_ollama.py` (needs Ollama and
  `nomic-embed-text`). Run it before a release, together with a manual journey: import, embed, observe, save a group,
  compose, build a zine, export.
- **Packaged build:** `packaging/windows/build_candidate.py` freezes the engine, builds the app, runs the copyleft audit,
  verifies the package and then runs the two smokes (`smoke_engine.py`, `smoke_release.py`). See
  `packaging/windows/README.md`. The smokes need a built `Speculate.exe`, so they are not part of CI.
- **Dependency advisories:** `python packaging/windows/audit_dependencies.py --output <report.json>` (sends public
  package names and versions to PyPI's advisory API).

## Known flakiness

`test_immutable_publication_is_exclusive_across_store_instances` (v1 publishing) failed once under heavy load and has
not reproduced; if it fails alone, rerun it before investigating.

## What is not covered

The NSIS installer's install, upgrade and uninstall lifecycle, clean-machine behaviour, and any signed build. Those
need a clean Windows machine and are a manual release gate.
