// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  BAND_BINS,
  MAX_HALF_WIDTH,
  MIN_HALF_WIDTH,
  halfWidth,
  themeBand,
  themeBands,
} from '../../../src/features/observe/lib/theme';

const peakAt = (band: Float32Array) => band.indexOf(Math.max(...band));
const sum = (band: Float32Array) => band.reduce((a, b) => a + b, 0);

describe('theme band (D2)', () => {
  it('an empty source is a flat band', () => {
    const band = themeBand([], []);
    expect(band).toHaveLength(BAND_BINS);
    expect(sum(band)).toBe(0);
  });

  it('a source with no passage of the theme is flat, however many passages it has', () => {
    const positions = Array.from({ length: 30 }, (_, i) => i / 29);
    expect(
      sum(
        themeBand(
          positions,
          positions.map(() => false),
        ),
      ),
    ).toBe(0);
  });

  it('a single passage is a soft bump at its position, never a block', () => {
    const band = themeBand([0.5], [true]);
    expect(peakAt(band)).toBeGreaterThanOrEqual(BAND_BINS / 2 - 1);
    expect(peakAt(band)).toBeLessThanOrEqual(BAND_BINS / 2);
    expect(Math.max(...band)).toBeGreaterThan(0.95);
    const reach = band.filter((v) => v > 0).length;
    expect(reach).toBeLessThanOrEqual(Math.ceil(2 * MAX_HALF_WIDTH * BAND_BINS) + 1);
    expect(band[0]).toBe(0);
    expect(band[BAND_BINS - 1]).toBe(0);
    // it fades: the bins beside the peak are lower than the peak
    expect(band[peakAt(band) + 3]).toBeLessThan(Math.max(...band));
  });

  it('a single passage at either end of the source still shows', () => {
    const start = themeBand([0], [true]);
    const end = themeBand([1], [true]);
    expect(start[0]).toBeGreaterThan(0);
    expect(end[BAND_BINS - 1]).toBeGreaterThan(0);
    expect(start[BAND_BINS - 1]).toBe(0);
  });

  it('a source that is all theme reads 1 along its whole length', () => {
    const positions = Array.from({ length: 80 }, (_, i) => i / 79);
    const band = themeBand(
      positions,
      positions.map(() => true),
    );
    expect(Math.min(...band)).toBeGreaterThan(0.97);
  });

  it('chapter-aligned passages: the theme in chapters 2 and 4 of five is high there and low elsewhere', () => {
    const positions = [0, 0.25, 0.5, 0.75, 1];
    const member = [false, true, false, true, false];
    const band = themeBand(positions, member);
    const at = (p: number) => band[Math.min(BAND_BINS - 1, Math.floor(p * BAND_BINS))]!;
    expect(at(0.25)).toBeGreaterThan(0.9);
    expect(at(0.75)).toBeGreaterThan(0.9);
    expect(at(0)).toBe(0);
    expect(at(0.5)).toBe(0);
    expect(at(1)).toBe(0);
    expect(at(0.25)).toBeGreaterThan(at(0.4)); // fading toward the neighbouring chapter
  });

  it('is deterministic and keeps its values between 0 and 1', () => {
    const positions = Array.from({ length: 200 }, (_, i) => (i * 37) % 200).map((v) => v / 199);
    const member = positions.map((_, i) => i % 3 === 0);
    const a = themeBand(positions, member);
    expect(Array.from(themeBand(positions, member))).toEqual(Array.from(a));
    expect(Math.min(...a)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...a)).toBeLessThanOrEqual(1);
  });

  it('ignores positions outside 0..1 by clamping and skips NaN', () => {
    const band = themeBand([-3, 5, Number.NaN], [true, true, true]);
    expect(band[0]).toBeGreaterThan(0);
    expect(band[BAND_BINS - 1]).toBeGreaterThan(0);
    expect(band.every((v) => Number.isFinite(v))).toBe(true);
  });

  it('the kernel narrows as the source grows, within its limits', () => {
    expect(halfWidth(1)).toBe(MAX_HALF_WIDTH);
    expect(halfWidth(5)).toBeLessThanOrEqual(MAX_HALF_WIDTH);
    expect(halfWidth(100)).toBeLessThan(halfWidth(10));
    expect(halfWidth(100000)).toBe(MIN_HALF_WIDTH);
  });

  it('themeBands: one band per source, from the region of each passage', () => {
    const map = {
      sources: ['a', 'b', 'empty'],
      sourceIdx: Int32Array.from([0, 0, 0, 0, 1, 1]),
      position: Float32Array.from([0, 0.33, 0.66, 1, 0, 1]),
    };
    const view = {
      pointFine: Int32Array.from([7, 7, 3, 3, 3, 3]),
      pointCoarse: Int32Array.from([1, 1, 1, 1, 2, 2]),
    };
    const fine = themeBands(map, view, { id: 7, level: 'fine' });
    expect([...fine.keys()]).toEqual(['a', 'b', 'empty']);
    expect(fine.get('a')!.members).toBe(2);
    expect(fine.get('b')!.members).toBe(0);
    expect(Math.max(...fine.get('b')!.values)).toBe(0);
    expect(Math.max(...fine.get('empty')!.values)).toBe(0);
    expect(fine.get('a')!.values[0]).toBeGreaterThan(0.5);
    const coarse = themeBands(map, view, { id: 2, level: 'coarse' });
    expect(coarse.get('b')!.members).toBe(2);
    expect(coarse.get('a')!.members).toBe(0);
  });
});
