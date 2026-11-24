import { describe, expect, it } from 'vitest';
import {
  inkHex,
  misregistration,
  nearestInk,
  remapEffects,
  snapTint,
  toInkColour,
} from '../../../src/features/zines/riso';
import { convertToRiso } from '../../../src/mock/zine-riso';
import { blankPage, newShapeFrame, newTextFrame } from '../../../src/features/zines/model';

describe('ink and tint', () => {
  it('blends the ink over the paper', () => {
    expect(inkHex('blue', 0)).toBe('#F7F3EA');
    expect(inkHex('blue', 100)).toBe('#0078BF');
    expect(inkHex('blue', 50)).toBe('#7CB6D4'); // ink_rgb in riso.py rounds halves to even
  });
  it('finds the nearest ink and tint in 5 % steps', () => {
    expect(nearestInk('#0078BF', ['fluorescent_pink', 'blue'])).toEqual({ ink: 'blue', tint: 100 });
    expect(nearestInk('#F7F3EA', ['blue', 'fluorescent_pink'])).toEqual({ ink: 'blue', tint: 0 });
    const n = nearestInk('#FF48B0', ['fluorescent_pink', 'blue']);
    expect(n.ink).toBe('fluorescent_pink');
    expect(n.tint % 5).toBe(0);
  });
  it('maps an ink outside the set through its catalogue colour', () => {
    const r = toInkColour({ ink: 'red', tint: 100 }, ['fluorescent_pink', 'blue']);
    expect(['fluorescent_pink', 'blue']).toContain(r.ink);
    expect(toInkColour({ ink: 'blue', tint: 40 }, ['blue'])).toEqual({ ink: 'blue', tint: 40 });
  });
  it('snaps tints to 5 %', () => {
    expect([snapTint(12), snapTint(13), snapTint(-4), snapTint(120)]).toEqual([10, 15, 0, 100]);
  });
  it('remaps effect colours to inks', () => {
    const out = remapEffects(
      { marks: { color: '#ff48b0', thickness: 2 }, list: [{ fill: '#0078bf' }] },
      ['fluorescent_pink', 'blue'],
    );
    expect(out.marks.color).toEqual({ ink: 'fluorescent_pink', tint: 100 });
    expect(out.marks.thickness).toBe(2);
    expect(out.list[0]!.fill).toEqual({ ink: 'blue', tint: 100 });
  });
  it('misregistration is fixed per zine, within 0.1 to 0.4 mm and zero for the first ink', () => {
    const a = misregistration('z1', ['blue', 'fluorescent_pink', 'yellow']);
    expect(a).toEqual(misregistration('z1', ['blue', 'fluorescent_pink', 'yellow']));
    expect(a[0]).toEqual({ x: 0, y: 0 });
    for (const o of a.slice(1)) {
      const d = Math.hypot(o.x, o.y);
      expect(d).toBeGreaterThanOrEqual(0.1 - 1e-9);
      expect(d).toBeLessThanOrEqual(0.4 + 1e-9);
    }
    expect(misregistration('z1', ['blue', 'yellow'], 0)[1]).toEqual({ x: 0, y: 0 });
  });
});

describe('turning riso on converts every colour', () => {
  it('reports what moved', () => {
    const t = newTextFrame({ x: 0.1, y: 0.1, w: 0.5, h: 0.2 }, 'hello');
    t.delta.runs = [{ start: 0, end: 5, color: '#0078bf', highlight: '#ffe800' }];
    t.fill = '#ff48b0';
    const s = newShapeFrame({ x: 0.1, y: 0.5, w: 0.3, h: 0.2 }, 'rect', '#111111');
    const page = {
      ...blankPage(),
      frames: [t, s],
      background: { color: '#f0f0f0', asset_id: null, fit: 'cover' as const },
    };
    const { pages, report } = convertToRiso([page], ['blue', 'fluorescent_pink'], '#F7F3EA');
    const f = pages[0]!.frames[0] as typeof t;
    expect(f.fill).toMatchObject({ ink: 'fluorescent_pink' });
    expect(f.delta.runs[0]!.color).toEqual({ ink: 'blue', tint: 100 });
    expect(report.changed_count).toBeGreaterThanOrEqual(4);
    expect(report.inks).toEqual(['blue', 'fluorescent_pink']);
    expect(JSON.stringify(pages)).not.toMatch(/"#[0-9a-f]{6}"/i);
  });
});

import fixture from './fixtures/riso.json';
import { inkRgb } from '../../../src/features/zines/riso';
describe('riso.ts matches riso.py', () => {
  it('ink_rgb', () => {
    for (const c of fixture.rgb)
      expect(inkRgb(c.ink, c.tint, c.paper), `${c.ink} ${c.tint}`).toEqual(c.rgb);
  });
  it('nearest_ink', () => {
    for (const c of fixture.nearest)
      expect(nearestInk(c.colour, c.inks, c.paper), `${c.colour} ${c.inks}`).toEqual(c.result);
  });
});
