import { describe, expect, it, vi } from 'vitest';
import { FitCache, fitRange, fitSize } from '../../../src/features/zines/fit';

describe('fitSize', () => {
  it('returns the max when it fits', () => {
    expect(fitSize({ min: 1, max: 5 }, () => true)).toEqual({ size: 5, overflow: false });
  });
  it('reports overflow at the minimum', () => {
    expect(fitSize({ min: 1, max: 5 }, () => false)).toEqual({ size: 1, overflow: true });
  });
  it('finds the largest size that fits within the step', () => {
    const limit = 3.37;
    const probe = vi.fn((s: number) => s <= limit);
    const r = fitSize({ min: 1, max: 8, step: 0.05 }, probe);
    expect(r.overflow).toBe(false);
    expect(limit - r.size).toBeLessThan(0.05);
    expect(r.size).toBeLessThanOrEqual(limit);
    expect(probe.mock.calls.length).toBeLessThan(16); // binary search, not a scan
  });
  it('derives the range from the frame', () => {
    expect(fitRange({ size: 4, min_size: null, max_size: null }).max).toBe(4);
    expect(fitRange({ size: 4, min_size: 2, max_size: 6 })).toEqual({ min: 2, max: 6 });
  });
});

describe('FitCache', () => {
  it('evicts the oldest entry', () => {
    const c = new FitCache(2);
    c.set('a', { size: 1, overflow: false });
    c.set('b', { size: 2, overflow: false });
    c.get('a');
    c.set('c', { size: 3, overflow: false });
    expect(c.get('b')).toBeUndefined();
    expect(c.get('a')?.size).toBe(1);
  });
});
