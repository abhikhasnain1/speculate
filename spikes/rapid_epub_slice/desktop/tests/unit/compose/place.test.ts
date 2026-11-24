import { describe, expect, it } from 'vitest';
import { PANEL_GAP, outOfView, placePanel } from '../../../src/features/compose/lib/place';

const view = { w: 1000, h: 700 };
const bounds = { left: 0, top: 100, right: 1000, bottom: 640 };
const size = { w: 420, h: 44 };
const word = (left: number, top: number, w = 60, h = 28) => ({
  left,
  top,
  right: left + w,
  bottom: top + h,
});

describe('word panel placement', () => {
  it('sits under the word, a gap below the line', () => {
    const a = word(200, 300);
    const p = placePanel({ anchor: a, size, bounds, view });
    expect(p.side).toBe('below');
    expect(p.top).toBe(a.bottom + PANEL_GAP);
    expect(p.left).toBe(200);
  });
  it('flips above when there is no room below, and then clears the line', () => {
    const a = word(200, 590);
    const p = placePanel({ anchor: a, size, bounds, view });
    expect(p.side).toBe('above');
    expect(p.top + size.h).toBeLessThanOrEqual(a.top - PANEL_GAP + 0.5);
  });
  it('never covers the word line wherever the word is (sweep)', () => {
    for (let y = 100; y <= 610; y += 5) {
      const a = word(300, y);
      const p = placePanel({ anchor: a, size, bounds, view });
      const covers = p.top < a.bottom && p.top + size.h > a.top;
      expect(covers, `y=${y}`).toBe(false);
      expect(p.top).toBeGreaterThanOrEqual(8);
      expect(p.top + size.h).toBeLessThanOrEqual(view.h - 8);
    }
  });
  it('stays inside the window sideways', () => {
    expect(placePanel({ anchor: word(900, 300), size, bounds, view }).left).toBe(1000 - 420 - 8);
    expect(placePanel({ anchor: word(-30, 300), size, bounds, view }).left).toBe(8);
  });
  it('uses the whole window when the sheet area is too short, and the bigger side when nothing fits', () => {
    const short = { left: 0, top: 280, right: 1000, bottom: 330 };
    const a = word(200, 290);
    expect(placePanel({ anchor: a, size, bounds: short, view }).side).toBe('below');
    const tiny = { w: 1000, h: 90 };
    const t = placePanel({ anchor: word(200, 30), size, bounds, view: tiny });
    expect(t.top).toBeGreaterThanOrEqual(8);
  });
  it('knows when the word is scrolled out of the visible sheet', () => {
    expect(outOfView(word(0, 50), bounds)).toBe(true);
    expect(outOfView(word(0, 700), bounds)).toBe(true);
    expect(outOfView(word(0, 300), bounds)).toBe(false);
    expect(outOfView(word(0, 90, 10, 20), bounds)).toBe(false); // half visible still counts
  });
});
