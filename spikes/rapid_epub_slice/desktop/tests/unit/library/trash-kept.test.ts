import { describe, expect, it } from 'vitest';
import { describeBlockers, describeKept } from '../../../src/features/trash/api';

describe('naming what keeps an item in the Trash (R12 wiki)', () => {
  it('names each kept item and what depends on it', () => {
    const skipped = [
      {
        kind: 'group' as const,
        id: 'g1',
        name: 'Stars and the night sky',
        reason: 'in_use',
        blockers: [{ kind: 'variant', id: 'v1', name: 'Draft 2 of Dusk' }],
      },
      { kind: 'group' as const, id: 'g2', name: 'No names', reason: 'in_use' },
    ];
    expect(describeKept(skipped)).toBe(
      '“Stars and the night sky” (used by variant “Draft 2 of Dusk”); “No names”',
    );
  });
  it('shortens long lists', () => {
    const b = [1, 2, 3].map((n) => ({ kind: 'variant', id: `v${n}`, name: `V${n}` }));
    expect(describeBlockers(b)).toBe('variant “V1”, variant “V2” and 1 more');
    const many = [1, 2, 3, 4].map((n) => ({
      kind: 'group' as const,
      id: `g${n}`,
      name: `G${n}`,
      reason: 'in_use',
    }));
    expect(describeKept(many)).toBe('“G1”; “G2”; “G3”; and 1 more');
  });
});
