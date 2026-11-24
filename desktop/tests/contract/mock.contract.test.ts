// @vitest-environment node
// The contract suite against the mock, served by MSW exactly as dev:mock and the Electron mock mode serve it.
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApi } from '../../src/api';
import { createMock } from '../../src/mock/handlers';
import { nodeMockOptions } from '../../src/mock/node';
import { makeFixtures } from './helpers';
import { ContractSuite } from './suite';

const server = setupServer();
let suite: ContractSuite;

beforeAll(() => {
  const { handlers } = createMock(nodeMockOptions({ jobDurationMs: 300 }));
  server.use(...handlers);
  server.listen({ onUnhandledFrame: 'error' });
  suite = new ContractSuite(createApi({ baseUrl: 'http://mock.speculate.test' }), {
    dir: makeFixtures(),
    jobTimeoutS: 20,
  });
});
afterAll(() => server.close());

describe('contract: mock (MSW)', () => {
  // Sections share state (ids created earlier), so they run in order within this file.
  it.each([
    'models',
    'sources',
    'collections',
    'databases and jobs',
    'chunks and map',
    'observe',
    'theme words (3A)',
    'paragraph groups',
    'editable texts and variants',
    'projects',
    'project archives (export, inspect, import)',
    'trash and deletes',
    'zines (list only)',
    'passage preview and formats (2B)',
    'build options (3D)',
  ])('%s', async (name) => {
    const before = suite.failures.length;
    await suite.sections.find((s) => s.name === name)!.run();
    expect(suite.failures.slice(before)).toEqual([]);
  });

  it('ran every check without a failure', () => {
    expect(suite.checks).toBeGreaterThan(200);
    expect(suite.failures).toEqual([]);
  });
});
