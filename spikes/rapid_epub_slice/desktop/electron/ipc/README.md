Platform IPC (S0). `channels.ts` holds the channel names shared with the preload script, `index.ts` registers the handlers
(every handler checks that the sender frame is the app origin or the dev server), `paths.ts` holds the path rules
(absolute local paths only; `openPath` refuses programs and scripts).

Main-process modules next to it: `engine-supervisor.ts` (launch, handshake, health, restart), `api-protocol.ts`
(`speculate-api://engine/v2/*` bridge), `app-protocol.ts` (`speculate-app://app` serves `dist/` with the CSP header),
`csp.ts`, `security.ts` (webPreferences, navigation and DevTools guards), `window-state.ts`, `logger.ts`,
`print-service.ts` (stub; S7 implements it).
