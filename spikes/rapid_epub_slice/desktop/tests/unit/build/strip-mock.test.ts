import { describe, expect, it } from 'vitest';
import { STUB_SOURCE, stripMock } from '../../../scripts/strip-mock.mjs';

type Hooks = {
  resolveId(source: string): string | null;
  load(id: string): string | null;
};
const hooks = (enabled: boolean) => stripMock(enabled) as unknown as Hooks;

describe('stripMock (Electron main build)', () => {
  it('leaves the mock alone when not enabled (dev, test and e2e builds)', () => {
    const p = hooks(false);
    expect(p.resolveId('../src/mock/node')).toBeNull();
    expect(p.load('\0speculate-mock-stub')).toBeNull();
  });

  it('replaces the mock entry with a stub that throws when enabled (packaging build)', () => {
    const p = hooks(true);
    const id = p.resolveId('../src/mock/node');
    expect(id).not.toBeNull();
    expect(p.resolveId('/repo/desktop/src/mock/node.ts')).toBe(id);
    expect(p.load(id!)).toBe(STUB_SOURCE);
    expect(STUB_SOURCE).toContain('throw');
  });

  it('does not touch other modules', () => {
    const p = hooks(true);
    expect(p.resolveId('./engine-supervisor')).toBeNull();
    expect(p.resolveId('../src/mock/handlers')).toBeNull();
    expect(p.load('/some/other/file.ts')).toBeNull();
  });
});
