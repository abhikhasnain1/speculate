// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApi, type Api } from '../../src/api';
import { MockEngine, type MockOptions } from '../../src/mock/engine';
import { toResponse } from '../../src/mock/handlers';
import { nodeMockOptions } from '../../src/mock/node';

const PARAS: Record<string, string> = {
  'harbour.txt':
    'The grey sea rolled under the pale harbour light. Gulls cried above the cold water.\n\nA lonely lighthouse watched the violent waves break against black rocks.\n\nSalt wind carried the sea song across the quiet bay.',
  'lantern.txt':
    'A paper lantern swung above the market stall. Warm light fell on the wet stones.\n\nThe engine of the night boat hummed beneath the harbour wall.\n\nChildren carried lanterns home through the rain.',
  'orchard.txt':
    'Green leaves opened in the warm orchard. Bees drifted between soft flowers.\n\nAn old gardener watered the roses every quiet morning.\n\nThe rain returned to the orchard at night.',
  'notes.rtf': 'Not a supported format.',
};

/** The same four fixture files run_contract.ps1 writes (harbour, lantern, orchard, and an unsupported notes.rtf). */
export function makeFixtures(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'speculate-contract-'));
  for (const [name, text] of Object.entries(PARAS))
    fs.writeFileSync(path.join(dir, name), text, 'utf8');
  return dir.replace(/\\/g, '/');
}

/** An Api that talks to a MockEngine directly (no network, no MSW). Used where real HTTP must keep working too. */
export function directMockApi(options: MockOptions = {}): { api: Api; engine: MockEngine } {
  const engine = new MockEngine(nodeMockOptions({ jobDurationMs: 300, ...options }));
  const fetchImpl: typeof fetch = async (input, init) => {
    const req = new Request(input as string, init);
    const url = new URL(req.url);
    let body: unknown = null;
    const text = req.method === 'GET' ? '' : await req.text();
    if (text) body = JSON.parse(text);
    return toResponse(engine.handle(req.method, url.pathname + url.search, body));
  };
  return { api: createApi({ baseUrl: 'http://mock.speculate.test', fetch: fetchImpl }), engine };
}
