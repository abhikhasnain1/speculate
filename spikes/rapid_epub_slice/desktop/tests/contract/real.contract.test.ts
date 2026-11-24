// @vitest-environment node
// The same suite against a real engine over HTTP. Enabled by SPECULATE_CONTRACT_URL, which scripts/contract-real.mjs
// sets after starting tests/v2/serve_fake_engine.py (fake embedder, temp data root). Also compares the exact key sets
// the engine and the mock returned for every labelled object.
import { describe, expect, it } from 'vitest';
import { createApi } from '../../src/api';
import { compareShapes, ContractSuite } from './suite';
import { directMockApi, makeFixtures } from './helpers';

const url = process.env.SPECULATE_CONTRACT_URL;

describe.skipIf(!url)('contract: real engine', () => {
  const dir = makeFixtures();
  const real = new ContractSuite(createApi({ baseUrl: url ?? '' }), { dir, jobTimeoutS: 120 });
  const names = real.sections.map((s) => s.name);

  it.each(names)('%s', async (name) => {
    const before = real.failures.length;
    await real.sections.find((s) => s.name === name)!.run();
    expect(real.failures.slice(before)).toEqual([]);
  });

  it('returns exactly the key sets the mock returns', async () => {
    const { api } = directMockApi();
    const mock = new ContractSuite(api, { dir, jobTimeoutS: 20 });
    for (const section of mock.sections) await section.run();
    expect(mock.failures).toEqual([]);
    expect(compareShapes(mock.observed, real.observed)).toEqual([]);
    expect(Object.keys(real.observed).length).toBeGreaterThan(40);
  });
});
