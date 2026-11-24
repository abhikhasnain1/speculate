import type { MockEngine, MockResponse } from '../engine';

export interface ExtContext {
  method: string;
  path: string; // without query, e.g. /v2/tags/foo
  seg: string[]; // path segments after /v2/
  query: Record<string, string>;
  body: Record<string, unknown>;
}
export type ExtHandler = (engine: MockEngine, ctx: ExtContext) => MockResponse | null;

const modules = import.meta.glob<{ handle?: ExtHandler }>(['./*.ts', '!./index.ts'], {
  eager: true,
});

/** Feature-owned mock handlers, consulted before the core router. Sorted by file name for determinism. */
export const EXT_HANDLERS: ExtHandler[] = Object.keys(modules)
  .sort()
  .map((k) => modules[k]?.handle)
  .filter((h): h is ExtHandler => typeof h === 'function');
