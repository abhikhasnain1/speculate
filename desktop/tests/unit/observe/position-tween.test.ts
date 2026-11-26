import { describe, expect, it } from 'vitest';
import {
  blendPositions,
  easeInOut,
  samePassages,
} from '../../../src/features/observe/lib/positionTween';

describe('position tween', () => {
  it('eases from 0 to 1 and stays inside', () => {
    expect(easeInOut(0)).toBe(0);
    expect(easeInOut(1)).toBe(1);
    expect(easeInOut(0.5)).toBeCloseTo(0.5);
    expect(easeInOut(-1)).toBe(0);
    expect(easeInOut(2)).toBe(1);
    expect(easeInOut(0.25)).toBeLessThan(0.25);
  });
  it('blends every coordinate, and ends exactly on the target', () => {
    const from = [0, 0, 0, 1, 1, 1];
    const to = [2, 4, 6, 1, 3, -1];
    expect(Array.from(blendPositions(from, to, 0.5))).toEqual([1, 2, 3, 1, 2, 0]);
    expect(Array.from(blendPositions(from, to, 1))).toEqual(to);
    expect(Array.from(blendPositions(from, to, 0))).toEqual(from);
  });
  it('only glides between maps of the same passages in the same order', () => {
    expect(samePassages(['a', 'b'], ['a', 'b'])).toBe(true);
    expect(samePassages(['a', 'b'], ['b', 'a'])).toBe(false);
    expect(samePassages(['a'], ['a', 'b'])).toBe(false);
  });
});
