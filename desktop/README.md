# Speculate desktop

The Speculate app: Electron + React + TypeScript + Vite, talking to the local Python engine (`../engine`, `/v2`). Engine contract:
`../docs/domain-spec.md`; release notes: `../docs/RELEASE_NOTES.md`; verification:
`../scripts/VERIFYING.md`; packaging: `../packaging/windows/README.md`.

## Run

1. Real engine: start it (`../scripts/start_engine.ps1`, dev engine on 127.0.0.1:8765, data in `%LOCALAPPDATA%\Speculate\data-v2` or `SPECULATE_DATA_ROOT`), then `npm ci` and `npm run dev`.
2. No engine or Ollama: `npm run dev:mock` (invented content, in memory).
3. Everything at once: `../scripts/verify_desktop.ps1`.

Environment: `SPECULATE_ENGINE_URL` (attach to an engine elsewhere), `SPECULATE_MOCK=1`, `SPECULATE_HIDDEN=1` (never show
the window; tests set it), `SPECULATE_USER_DATA`, `SPECULATE_LOG_DIR`, `SPECULATE_NOTICES_FILE` (engine side).

## Commands

| Command                         | What                                                                                                                                         |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm ci`                        | Install. If `node_modules/electron/dist` is missing run `npm run setup:electron` (npm 11 did not run electron's postinstall).                |
| `npm run dev`                   | Vite dev server + Electron, attached to the dev engine on 127.0.0.1:8765 (or `SPECULATE_ENGINE_URL`)                                         |
| `npm run dev:mock`              | Same with the MSW mock instead of an engine (`SPECULATE_MOCK=1`; also works in a plain browser with `VITE_SPECULATE_MOCK=1`)                 |
| `npm run build`                 | Renderer to `dist/`, main+preload to `dist-electron/` (CJS)                                                                                  |
| `npm run typecheck`             | `tsc -b` (renderer, electron, node configs; strict)                                                                                          |
| `npm run lint` / `format`       | ESLint / Prettier                                                                                                                            |
| `npm test`                      | Vitest (jsdom)                                                                                                                               |
| `npm run e2e`                   | Build, then Playwright-Electron. The window is hidden (`SPECULATE_HIDDEN=1`). Set `SPECULATE_TEST_PORT_OFFSET=<n>` to run beside another run |
| `npm run screens -- <route>...` | Headless PNGs of hash routes (1440x900, 1100x720, light/night); `--overlaps` prints layout problems. See `scripts/VERIFYING.md`              |
| `npm run shots:update`          | Regenerate the committed screenshots in `docs/design/release-polish/shots` (normal test runs write to a temp folder)                         |
| `npm run licenses`              | License allowlist check (MIT, ISC, BSD, Apache-2.0, MPL-2.0, ...)                                                                            |
| `npm run api:types`             | openapi-typescript against a running dev engine                                                                                              |
| `npm run contract:mock`         | The contract suite against the mock                                                                                                          |
| `npm run contract:real`         | Starts the real engine (fake embedder, temp data root), runs the suite against it and compares mock/engine key sets                          |

## Layout

- `electron/` main process, preload, `ipc/` (engine supervisor, app protocol, platform IPC, print service)
- `src/app/` router (hand-rolled hash router) and providers
- `src/api/`, `src/mock/` the typed `/v2` client and the in-memory mock engine
- `src/ui/`, `src/shell/`, `src/styles/` design system and application shell
- `src/features/` one folder per feature (library, observe, compose, zines, settings, wiki, ...)
- `src/print/` printing and PDF export
- `src/lib/` shared helpers
- `tests/unit|contract|e2e|visual` Vitest, the contract suite, Playwright-Electron and the visual harness
- `assets/` fonts, icons and sounds (licences in `../ASSET_LICENSES.yml`)
- `electron-builder.yml` win-unpacked, zip and NSIS targets (driven by `../packaging/windows/build_candidate.py`)

Dependency versions are exact-pinned. TypeScript is 5.9.3 because openapi-typescript peers on TS 5.x.

## Mock parity

Every engine endpoint the app uses has a mock: the core in `src/mock/engine.ts`, additions per area in `src/mock/ext/*.ts` (tags, trash, zines-v2, compose, shell, `settings-data` for data folder, backup/restore and notices). The contract suite (`tests/contract`) runs against both and `contract:real` compares their key sets.
