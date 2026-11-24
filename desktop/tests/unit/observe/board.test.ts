import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  COLS,
  MIN_H,
  MIN_W,
  firstFree,
  moveTo,
  overlaps,
  resizeTo,
  setCollapsed,
  tidy,
  unitsFor,
  type Box,
} from '../../../src/features/observe/lib/board';
import { cellKey, type CellConfig } from '../../../src/features/observe/lib/compare';
import { STORE_KEY, resetObserveStore, useObserveStore } from '../../../src/features/observe/store';

const box = (x: number, y: number, w = 4, h = 6, collapsed = false): Box => ({
  x,
  y,
  w,
  h,
  collapsed,
});
const noOverlap = (m: ReadonlyMap<number, Box>) => {
  const list = [...m.values()];
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++) expect(overlaps(list[i]!, list[j]!)).toBe(false);
};
const q = (text: string, top_n = 5): CellConfig => ({
  kind: 'query',
  db_id: 'db1',
  spec: { kind: 'text', text },
  top_n,
  per_source: false,
});

describe('board layout', () => {
  it('moves a card and pushes the cards in its way aside, snapped to the grid', () => {
    const layout = new Map([
      [1, box(0, 0)],
      [2, box(4, 0)],
      [3, box(8, 0)],
    ]);
    const moved = moveTo(layout, 1, 4, 0); // onto card 2
    expect(moved.get(1)).toMatchObject({ x: 4, y: 0 });
    expect(moved.get(2)!.y).toBeGreaterThanOrEqual(6);
    expect(moved.get(3)).toMatchObject({ x: 8, y: 0 }); // untouched
    noOverlap(moved);
    // out-of-range targets are clamped to the board
    expect(moveTo(layout, 3, 99, -4).get(3)).toMatchObject({ x: COLS - 4, y: 0 });
  });

  it('resizes from the corner, keeps a minimum size, and pushes neighbours down', () => {
    const layout = new Map([
      [1, box(0, 0)],
      [2, box(4, 0)],
    ]);
    const wide = resizeTo(layout, 1, 8, 8);
    expect(wide.get(1)).toMatchObject({ w: 8, h: 8 });
    expect(wide.get(2)!.y).toBeGreaterThanOrEqual(8);
    noOverlap(wide);
    expect(resizeTo(layout, 1, 0, 0).get(1)).toMatchObject({ w: MIN_W, h: MIN_H });
    expect(resizeTo(layout, 1, 99, 5).get(1)!.w).toBe(COLS);
  });

  it('a collapsed card takes one row, so others can use the space; expanding pushes them down again', () => {
    const layout = new Map([
      [1, box(0, 0)],
      [2, box(0, 6)],
    ]);
    const collapsed = setCollapsed(layout, 1, true);
    expect(collapsed.get(1)!.collapsed).toBe(true);
    expect(overlaps(collapsed.get(1)!, box(0, 1))).toBe(false);
    const open = setCollapsed(moveTo(collapsed, 2, 0, 1), 1, false);
    noOverlap(open);
  });

  it('finds the first free spot, and tidies in reading order', () => {
    expect(firstFree([])).toMatchObject({ x: 0, y: 0 });
    expect(firstFree([box(0, 0)])).toMatchObject({ x: 4, y: 0 });
    const full = firstFree([box(0, 0), box(4, 0), box(8, 0)]);
    expect(full.y).toBeGreaterThan(0);
    const t = tidy([5, 6, 7, 8]);
    noOverlap(t);
    expect(t.get(8)).toMatchObject({ x: 0, y: 10 });
    expect(unitsFor(130, 100)).toBe(1);
    expect(unitsFor(40, 0)).toBe(0);
  });
});

describe('board store', () => {
  beforeEach(() => resetObserveStore());
  afterEach(() => resetObserveStore());

  it('places each new cell in a free spot and never lets cells overlap', () => {
    const s = useObserveStore.getState();
    for (let i = 0; i < 5; i++) expect(s.addCell(q(`cell ${i}`))).toBe(true);
    const boxes = new Map(useObserveStore.getState().cells.map((c) => [c.uid, c.box]));
    noOverlap(boxes);
    const first = useObserveStore.getState().cells[0]!;
    useObserveStore.getState().moveCell(first.uid, 4, 0);
    useObserveStore.getState().resizeCell(first.uid, 8, 8);
    noOverlap(new Map(useObserveStore.getState().cells.map((c) => [c.uid, c.box])));
    expect(useObserveStore.getState().cells[0]!.box).toMatchObject({ x: 4, y: 0, w: 8, h: 8 });
  });

  it('refuses a duplicate cell and anything past nine', () => {
    const s = useObserveStore.getState();
    expect(s.addCell(q('same'))).toBe(true);
    expect(s.addCell(q('same'))).toBe(false);
    expect(cellKey(q('same', 6))).not.toBe(cellKey(q('same', 5)));
    for (let i = 0; i < 12; i++) s.addCell(q(`n${i}`));
    expect(useObserveStore.getState().cells).toHaveLength(9);
  });

  it('remembers positions, sizes and collapsed state across a restart', () => {
    const s = useObserveStore.getState();
    s.addCell(q('one'));
    s.addCell(q('two'));
    const [a, b] = useObserveStore.getState().cells;
    s.moveCell(b!.uid, 6, 12);
    s.resizeCell(b!.uid, 5, 7);
    s.collapseCell(a!.uid, true);
    s.setShowOverlap(true);
    const saved = window.localStorage.getItem(STORE_KEY);
    expect(saved).toBeTruthy();
    const expected = useObserveStore.getState().cells.map((c) => ({ uid: c.uid, box: c.box }));
    // a fresh start: empty memory, same storage
    useObserveStore.setState({ cells: [], showOverlap: false });
    window.localStorage.setItem(STORE_KEY, saved!);
    void useObserveStore.persist.rehydrate();
    const again = useObserveStore.getState();
    expect(again.cells.map((c) => ({ uid: c.uid, box: c.box }))).toEqual(expected);
    expect(again.showOverlap).toBe(true);
    // new cells carry on from the highest id
    again.addCell(q('three'));
    expect(new Set(useObserveStore.getState().cells.map((c) => c.uid)).size).toBe(3);
  });

  it('survives damaged storage and storage that throws', () => {
    window.localStorage.setItem(
      STORE_KEY,
      JSON.stringify({
        state: { cells: [{ uid: 1, cfg: q('ok'), box: { x: 'no' } }, { nonsense: true }] },
        version: 1,
      }),
    );
    void useObserveStore.persist.rehydrate();
    const cells = useObserveStore.getState().cells;
    expect(cells).toHaveLength(1);
    expect(cells[0]!.box.w).toBeGreaterThan(0);
    const real = Storage.prototype.getItem;
    Storage.prototype.getItem = () => {
      throw new Error('blocked');
    };
    try {
      expect(() => void useObserveStore.persist.rehydrate()).not.toThrow();
    } finally {
      Storage.prototype.getItem = real;
    }
  });
});
