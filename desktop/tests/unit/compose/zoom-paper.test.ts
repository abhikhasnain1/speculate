import { describe, expect, it } from 'vitest';
import {
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STEPS,
  clampZoom,
  fitZoom,
  formatZoom,
  parseZoomInput,
  scrollForAnchor,
  stepZoom,
  wheelFactor,
} from '../../../src/features/compose/lib/zoom';
import {
  PAPERS,
  dimensions,
  paperMm,
  paperPx,
  readPaper,
} from '../../../src/features/compose/lib/paper';

describe('zoom maths', () => {
  it('runs from 25% to 800% and never past', () => {
    expect(ZOOM_MIN).toBe(0.25);
    expect(ZOOM_MAX).toBe(8);
    expect(clampZoom(0.01)).toBe(0.25);
    expect(clampZoom(50)).toBe(8);
    expect(clampZoom(Number.NaN)).toBe(1);
    expect(ZOOM_STEPS[0]).toBe(0.25);
    expect(ZOOM_STEPS[ZOOM_STEPS.length - 1]).toBe(8);
  });
  it('steps through the list from any zoom, and stops at the ends', () => {
    expect(stepZoom(1, 1)).toBe(1.1);
    expect(stepZoom(1, -1)).toBe(0.9);
    expect(stepZoom(1.03, 1)).toBe(1.1);
    expect(stepZoom(1.03, -1)).toBe(1);
    expect(stepZoom(8, 1)).toBe(8);
    expect(stepZoom(0.25, -1)).toBe(0.25);
    let z = 1;
    for (let i = 0; i < 40; i++) z = stepZoom(z, 1);
    expect(z).toBe(8);
  });
  it('the wheel zooms in on a negative delta and out on a positive one, gently', () => {
    expect(wheelFactor(-100)).toBeGreaterThan(1);
    expect(wheelFactor(100)).toBeLessThan(1);
    expect(wheelFactor(-100) * wheelFactor(100)).toBeCloseTo(1, 6);
    expect(wheelFactor(-100)).toBeLessThan(1.4);
    expect(wheelFactor(-2)).toBeCloseTo(1.004, 2); // a trackpad pinch is many small deltas
  });
  it('reads a typed percentage', () => {
    expect(parseZoomInput('150')).toBe(1.5);
    expect(parseZoomInput(' 150% ')).toBe(1.5);
    expect(parseZoomInput('62,5')).toBe(0.625);
    expect(parseZoomInput('2x')).toBe(2);
    expect(parseZoomInput('5')).toBe(0.25);
    expect(parseZoomInput('9000')).toBe(8);
    expect(parseZoomInput('abc')).toBeNull();
    expect(parseZoomInput('')).toBeNull();
    expect(parseZoomInput('-20')).toBeNull();
    expect(formatZoom(1.26)).toBe('126%');
  });
  it('keeps the point under the pointer where it was', () => {
    // sheet starts at x=100 (zoom 1), pointer at x=400: sheet point 300 units. Zooming to 2 puts it at 100 + 600 = 700,
    // so the scroll must move 300 to bring it back under the pointer.
    const next = scrollForAnchor({ scroll: 0, sheetStart: 100, unit: 300, zoom: 2, anchor: 400 });
    expect(100 - next + 300 * 2).toBe(400);
  });
  it('fit width fills the room', () => {
    expect(fitZoom(800, 400)).toBe(2);
    expect(fitZoom(100, 4000)).toBe(0.25);
    expect(fitZoom(0, 400)).toBe(1);
  });
});

describe('paper sizes', () => {
  it('offers the eight standard sizes with their real dimensions', () => {
    expect(PAPERS.map((p) => p.label)).toEqual([
      'A3',
      'A4',
      'A5',
      'A6',
      'B5',
      'US Letter',
      'US Legal',
      'Tabloid',
    ]);
    expect(dimensions('a4')).toBe('210 × 297 mm');
    expect(dimensions('a4', 'landscape')).toBe('297 × 210 mm');
    expect(dimensions('letter')).toBe('215.9 × 279.4 mm');
    expect(dimensions('legal')).toBe('215.9 × 355.6 mm');
    expect(dimensions('tabloid')).toBe('279.4 × 431.8 mm');
    expect(dimensions('b5')).toBe('176 × 250 mm');
    expect(paperMm({ size: 'a3', orientation: 'portrait' })).toEqual({ w: 297, h: 420 });
  });
  it('is 96 pixels to the inch', () => {
    expect(paperPx({ size: 'a4', orientation: 'portrait' })).toEqual({ w: 794, h: 1123 });
    expect(paperPx({ size: 'letter', orientation: 'landscape' })).toEqual({ w: 1056, h: 816 });
  });
  it('reads what the engine stored, and nothing for an older composition', () => {
    expect(readPaper(undefined)).toBeNull();
    expect(readPaper({})).toBeNull();
    expect(readPaper({ size: 'a0' })).toBeNull();
    expect(readPaper({ size: 'a5', orientation: 'landscape' })).toEqual({
      size: 'a5',
      orientation: 'landscape',
    });
    expect(readPaper({ size: 'a5' })).toEqual({ size: 'a5', orientation: 'portrait' });
  });
});
