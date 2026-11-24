Typed /v2 client (S0). `types.ts` is hand-written from the domain spec and the mock shapes; when `npm run api:types`
generates `generated/schema.ts`, replace its definitions with aliases of the generated schemas (nothing else imports the
generated file). `client.ts` is the fetch core (normalised `{code, message, details, status}` errors, typed
`RevisionConflictError`), `endpoints.ts` has one method per endpoint, `queries/` has the TanStack Query keys, hooks and
invalidation helpers per entity, `provider.tsx` mounts the API and the query client.

Base URL: `speculate-api://engine` inside Electron (the main process injects the Bearer token); same-origin in a plain
browser (MSW in mock mode, the Vite proxy to 127.0.0.1:8765 otherwise).
