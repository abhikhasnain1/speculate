import { describe, expect, it } from 'vitest';
import fixture from './fixtures/impose.json';
import {
  geometry,
  panelOrigin,
  placements,
  sheetMarks,
  sheetSpecs,
  simulateBooklet,
  simulateSheet,
} from '../../../src/features/zines/impose';

// impose.json is generated from engine/wisp_slice/v2/zines/impose.py (fixtures/gen_impose.py): the port must match it.
describe('impose.ts matches impose.py', () => {
  for (const [name, p] of Object.entries(fixture.papers)) {
    it(`geometry on ${name}`, () => {
      const g = geometry(p.paper_mm[0]!, p.paper_mm[1]!);
      expect(g.margin).toBeCloseTo(p.margin_mm, 6);
      expect(g.panelW).toBeCloseTo(p.panel_w_mm, 6);
      expect(g.panelH).toBeCloseTo(p.panel_h_mm, 6);
    });
  }
  for (const fmt of ['mini8', 'two_sheet16'] as const) {
    it(`sheet specs for ${fmt}`, () => {
      const specs = sheetSpecs(fmt);
      const want = fixture.formats[fmt];
      expect(specs).toHaveLength(want.length);
      specs.forEach((s, i) => {
        expect(s.number).toBe(want[i]!.number);
        expect(s.label).toBe(want[i]!.label);
        expect(Object.fromEntries(Object.entries(s.cells).map(([k, v]) => [k, [...v]]))).toEqual(
          want[i]!.cells,
        );
      });
    });
    it(`the folded ${fmt} reads in order`, () => {
      const order = simulateBooklet(sheetSpecs(fmt));
      expect(order).toEqual(fixture.booklet[fmt]);
      expect(order).toEqual(Array.from({ length: order.length }, (_, i) => i + 1));
    });
  }
  it('rejects a panel under 25 mm like the engine', () => {
    expect(() => geometry(100, 80)).toThrow('paper_too_small');
  });
  it('places page 1 bottom right and rotates the top row', () => {
    const g = geometry(297, 210);
    const [first] = placements(sheetSpecs('mini8')[0]!, g);
    expect(first!.page).toBe(1);
    expect(first!.x).toBeCloseTo(panelOrigin(g, 1, 3).x);
    expect(first!.rotation).toBe(0);
    expect(placements(sheetSpecs('mini8')[0]!, g).find((p) => p.page === 2)!.rotation).toBe(180);
  });
  it('has one solid cut between the middle panels and fold lines elsewhere', () => {
    const marks = sheetMarks(geometry(297, 210));
    expect(marks.filter((m) => m.kind === 'cut')).toHaveLength(1);
    expect(marks.filter((m) => m.kind === 'fold')).toHaveLength(5);
    expect(marks.filter((m) => m.kind === 'crop')).toHaveLength(8);
  });
  it('simulateSheet throws for a panel that would read upside down', () => {
    const bad = { ...sheetSpecs('mini8')[0]!.cells, 2: [0, 3, 0] as const };
    expect(() => simulateSheet(bad)).toThrow();
  });
});
