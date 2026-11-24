# Mock extensions (window 2)

Each feature adds mock behaviour for new engine endpoints in its OWN file here, e.g. `tags.ts`, `search.ts`.
A module exports `handle(engine, ctx)` returning a MockResponse, or `null` to fall through to the core MockEngine.
Modules are discovered with `import.meta.glob` (see `index.ts`); never edit another area's file or `engine.ts`.
Extension state lives in `engine.ext[<area>]` (create it lazily).
