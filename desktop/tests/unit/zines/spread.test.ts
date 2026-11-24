import { beforeEach, describe, expect, it } from 'vitest';
import { blankPage } from '../../../src/features/zines/model';
import type { ZineV2 } from '../../../src/features/zines/model';
import { sameSpread, slotOf, spreadFor } from '../../../src/features/zines/spread';
import { useDoc, useView } from '../../../src/features/zines/store';

describe('spreads: which pages face each other', () => {
  it('the cover is alone, then pages pair 2-3, 4-5, and an odd last page is alone', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map((i) => spreadFor(i, 7))).toEqual([
      [0],
      [1, 2],
      [1, 2],
      [3, 4],
      [3, 4],
      [5, 6],
      [5, 6],
    ]);
    expect(spreadFor(5, 6)).toEqual([5]);
    expect(spreadFor(0, 1)).toEqual([0]);
  });
  it('every page keeps its side of the spine, alone or not', () => {
    expect([0, 1, 2, 3, 4, 5].map(slotOf)).toEqual([
      'right',
      'left',
      'right',
      'left',
      'right',
      'left',
    ]);
    // so a lone cover is on the right and a lone last page is on the left, as in a book
    expect(slotOf(spreadFor(0, 8)[0]!)).toBe('right');
    expect(slotOf(spreadFor(7, 8)[0]!)).toBe('left');
  });
  it('knows when two pages share a spread', () => {
    expect(sameSpread(1, 2, 8)).toBe(true);
    expect(sameSpread(2, 3, 8)).toBe(false);
    expect(sameSpread(0, 1, 8)).toBe(false);
  });
});

describe('page turns queue instead of being refused', () => {
  beforeEach(() => {
    const pages = Array.from({ length: 8 }, (_, i) => blankPage(`p${i}`));
    useDoc.getState().load({
      id: 'z',
      title: 'z',
      description: '',
      format: 'reader',
      page_size: 'A6',
      custom_mm: null,
      revision: 0,
      version: 2,
      riso: { enabled: false, inks: [], paper: '#ffffff' },
      created_at: '',
      updated_at: '',
      page_count: 8,
      export_count: 0,
      finished_size_mm: { w_mm: 105, h_mm: 148 },
      pages,
    } as ZineV2);
    useView.setState({ turning: false });
  });
  it('the document goes where it is asked even while a turn plays: the canvas queues the turns', () => {
    const doc = useDoc.getState();
    doc.setPage(1);
    useView.setState({ turning: true });
    doc.setPage(3);
    expect(useDoc.getState().pageIndex).toBe(3);
    doc.setPage(5);
    expect(useDoc.getState().pageIndex).toBe(5);
    useView.setState({ turning: false });
  });
});
