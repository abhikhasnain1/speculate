import { describe, expect, it } from 'vitest';
import { align, distribute, snapMove, snapResize } from '../../../src/features/zines/snap';
import type { Rect, SnapContext } from '../../../src/features/zines/snap';

const page = { w: 100, h: 140 };
const ctx = (others: Rect[] = [], extra: Partial<SnapContext> = {}): SnapContext => ({
  page,
  others,
  threshold: 2,
  ...extra,
});

describe('snapMove', () => {
  it('snaps to page edges, centre and margins', () => {
    expect(snapMove({ x: 1, y: 30, w: 20, h: 20 }, ctx()).rect.x).toBe(0);
    const c = snapMove({ x: 39, y: 30, w: 20, h: 20 }, ctx());
    expect(c.rect.x).toBe(40); // centre of the frame on the centre of the page
    expect(c.lines.some((l) => l.axis === 'x' && l.kind === 'center')).toBe(true);
    const m = snapMove(
      { x: 9, y: 30, w: 20, h: 20 },
      ctx([], { margins: { left: 8, right: 8, top: 9, bottom: 10 } }),
    );
    expect(m.rect.x).toBe(8);
    expect(m.lines.some((l) => l.kind === 'margin')).toBe(true);
  });
  it('does not snap beyond the threshold', () => {
    const r = snapMove({ x: 10, y: 30, w: 20, h: 20 }, ctx());
    expect(r.snappedX).toBe(false);
    expect(r.rect.x).toBe(10);
  });
  it('snaps to another frame edge and draws a line spanning both', () => {
    const other = { x: 50, y: 10, w: 30, h: 20 };
    const r = snapMove({ x: 49, y: 60, w: 20, h: 20 }, ctx([other]));
    expect(r.rect.x).toBe(50);
    const line = r.lines.find((l) => l.axis === 'x' && l.pos === 50 && l.kind === 'edge')!;
    expect(line.from).toBe(10);
    expect(line.to).toBe(80);
  });
  it('snaps to guides', () => {
    const r = snapMove({ x: 20, y: 33, w: 10, h: 10 }, ctx([], { guides: { x: [], y: [35] } }));
    expect(r.rect.y).toBe(35); // top edge to the guide
    expect(r.lines.some((l) => l.kind === 'guide')).toBe(true);
  });
  it('finds equal spacing between two neighbours and labels the gaps', () => {
    const a = { x: 5, y: 10, w: 20, h: 20 };
    const b = { x: 75, y: 10, w: 20, h: 20 }; // gap 50 between them, a 20 wide frame leaves 15 each side
    const r = snapMove({ x: 39, y: 12, w: 20, h: 20 }, ctx([a, b], { threshold: 3 }));
    expect(r.rect.x).toBeCloseTo(40, 5);
    expect(r.gaps.map((g) => g.label)).toEqual(['15 mm', '15 mm']);
  });
  it('continues an existing rhythm', () => {
    const a = { x: 5, y: 10, w: 20, h: 20 };
    const b = { x: 35, y: 10, w: 20, h: 20 }; // gap 10
    const r = snapMove({ x: 64, y: 10, w: 20, h: 20 }, ctx([a, b], { threshold: 3 }));
    expect(r.rect.x).toBe(65);
    expect(r.gaps.length).toBeGreaterThanOrEqual(2);
  });
  it('ignores frames that do not overlap across the other axis for spacing', () => {
    const a = { x: 5, y: 100, w: 20, h: 20 };
    const b = { x: 75, y: 100, w: 20, h: 20 };
    const r = snapMove({ x: 37.5, y: 10, w: 20, h: 20 }, ctx([a, b], { threshold: 3 }));
    expect(r.gaps).toEqual([]);
  });
});

describe('snapResize', () => {
  it('snaps a dragged edge to a target', () => {
    const r = snapResize({ x: 10, y: 10, w: 39, h: 20 }, { right: true }, ctx());
    expect(r.rect.w).toBe(40); // right edge on the page centre (50)
    expect(r.rect.x).toBe(10);
  });
  it('matches the size of another frame', () => {
    const other = { x: 10, y: 80, w: 33, h: 10 };
    const r = snapResize(
      { x: 60, y: 10, w: 32, h: 20 },
      { right: true },
      ctx([other], { threshold: 2 }),
    );
    expect(r.rect.w).toBe(33);
    expect(r.sizes[0]?.label).toBe('33 mm');
  });
  it('refuses to collapse below the minimum', () => {
    const r = snapResize({ x: 10, y: 10, w: 2, h: 20 }, { left: true }, ctx(), 3);
    expect(r.rect.w).toBe(2);
  });
});

describe('align and distribute', () => {
  const rs: Rect[] = [
    { x: 0, y: 0, w: 10, h: 10 },
    { x: 30, y: 5, w: 20, h: 10 },
    { x: 80, y: 20, w: 10, h: 10 },
  ];
  it('distributes evenly keeping the ends', () => {
    const out = distribute(rs, 'x');
    expect(out[0]!.x).toBe(0);
    expect(out[2]!.x).toBe(80);
    expect(out[1]!.x - (out[0]!.x + 10)).toBeCloseTo(out[2]!.x - (out[1]!.x + 20), 6);
  });
  it('aligns to the common bounds, or the page for one frame', () => {
    expect(align(rs, 'right', page).map((r) => r.x + r.w)).toEqual([90, 90, 90]);
    expect(align([rs[0]!], 'centre', page)[0]!.x).toBe(45);
  });
});
