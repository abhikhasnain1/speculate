In-memory /v2 mock (S0), mirroring the engine with the same seed ids, titles and rules.
`engine.ts` routes and validates; `zines.ts` is the zines store (freeform model v2 only, as in the engine since S9c), with
`zine-riso.ts` (riso rules) and `zine-picture.ts` (picture derivatives) beside it.
`handlers.ts` wraps the engine in one MSW catch-all for `*/v2/*`.

- Electron mock mode (`SPECULATE_MOCK=1`, set by `npm run dev:mock`): MSW runs in the main process (`node.ts`), so the
  real `speculate-api://` bridge is exercised.
- Plain browser (`VITE_SPECULATE_MOCK=1`): MSW service worker (`browser.ts`, served by the Vite dev server only).
- Tests build a `MockEngine` directly (`tests/contract/helpers.ts`) and can inject the clock (`now`).
