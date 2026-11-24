import { describe, expect, it } from 'vitest';
import { axisLine, axisTint, extended, polesOf } from '../../../src/features/observe/lib/axis3d';

describe('polesOf', () => {
  it('an axis query has its two ends', () => {
    expect(polesOf({ kind: 'axis', negative: 'calm', positive: 'violent' })).toEqual({
      negative: 'calm',
      positive: 'violent',
    });
  });
  it('arithmetic with plus and minus terms has a plus side and a minus side', () => {
    expect(
      polesOf({
        kind: 'arithmetic',
        terms: [{ text: 'sea', weight: 1 }, { text: 'storm' }, { text: 'calm', weight: -1 }],
      }),
    ).toEqual({ negative: 'calm', positive: 'sea + storm' });
  });
  it('plain text and all-plus arithmetic have no axis', () => {
    expect(polesOf({ kind: 'text', text: 'rain' })).toBeNull();
    expect(polesOf({ kind: 'arithmetic', terms: [{ text: 'a' }, { text: 'b' }] })).toBeNull();
    expect(polesOf(null)).toBeNull();
  });
});

describe('axisLine', () => {
  // 40 points along x from -1 to 1; the value is the x coordinate
  const n = 40;
  const pos = new Float32Array(n * 3);
  const values: number[] = [];
  for (let i = 0; i < n; i++) {
    pos[i * 3] = -1 + (2 * i) / (n - 1);
    values.push(pos[i * 3]!);
  }
  it('puts the poles where the lowest and the highest passages are', () => {
    const line = axisLine(pos, values)!;
    expect(line.negative[0]).toBeLessThan(-0.85);
    expect(line.positive[0]).toBeGreaterThan(0.85);
    expect(line.hi).toBeGreaterThan(line.lo);
    const e = extended(line);
    expect(e.from[0]).toBeLessThan(line.negative[0]);
    expect(e.to[0]).toBeGreaterThan(line.positive[0]);
  });
  it('draws nothing without values, with a wrong count, or when every point is the same', () => {
    expect(axisLine(pos, undefined)).toBeNull();
    expect(axisLine(pos, values.slice(1))).toBeNull();
    expect(axisLine(new Float32Array(n * 3), values)).toBeNull();
  });
});

describe('axisTint', () => {
  it('runs from the low colour through the neutral to the high colour', () => {
    const lo = axisTint(0, 0, 1, '#808080');
    const mid = axisTint(0.5, 0, 1, '#808080');
    const hi = axisTint(1, 0, 1, '#808080');
    expect(mid).toBe('#808080');
    expect(new Set([lo, mid, hi]).size).toBe(3);
    expect(axisTint(-5, 0, 1, '#808080')).toBe(lo);
    expect(axisTint(5, 0, 1, '#808080')).toBe(hi);
  });
});
