import { describe, expect, it } from 'vitest';
import {
  DotGrid,
  EXACT_MAX,
  beeswarm,
  columnSwarm,
  layoutSwarm,
} from '../../../src/features/observe/lib/beeswarm';
import { strip } from '../../../src/features/observe/components/MapViewAxis';

/** A small deterministic pseudo-random sequence, so the tests need no randomness of their own. */
function sequence(n: number, seed = 1): number[] {
  let s = seed;
  return Array.from({ length: n }, () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  });
}
/** A bell-shaped spread of scores (a sum of uniforms), like the scores of an axis query. */
function bell(n: number, seed = 3): number[] {
  const a = sequence(n * 4, seed);
  return Array.from(
    { length: n },
    (_, i) => (a[4 * i]! + a[4 * i + 1]! + a[4 * i + 2]! + a[4 * i + 3]!) / 4,
  );
}

function overlaps(x: ArrayLike<number>, y: ArrayLike<number>, r: number): number {
  let bad = 0;
  const order = Array.from({ length: x.length }, (_, i) => i).sort((a, b) => x[a]! - x[b]!);
  for (let a = 0; a < order.length; a++)
    for (let b = a + 1; b < order.length; b++) {
      const i = order[a]!;
      const j = order[b]!;
      if (x[j]! - x[i]! >= 2 * r) break;
      if ((x[i]! - x[j]!) ** 2 + (y[i]! - y[j]!) ** 2 < 4 * r * r - 1e-6) bad++;
    }
  return bad;
}

describe('the exact beeswarm', () => {
  it('puts a lone dot on the line and keeps far-apart dots on it', () => {
    expect(Array.from(beeswarm([50], 3))).toEqual([0]);
    expect(Array.from(beeswarm([10, 100, 300], 3))).toEqual([0, 0, 0]);
  });

  it('stacks dots that would overlap, on both sides of the line', () => {
    const y = beeswarm([100, 100, 100, 100, 100], 3);
    expect(Array.from(y).filter((v) => v === 0)).toHaveLength(1);
    expect(Array.from(y).some((v) => v > 0)).toBe(true);
    expect(Array.from(y).some((v) => v < 0)).toBe(true);
    expect(overlaps(new Array(5).fill(100), y, 3)).toBe(0);
  });

  it('never overlaps two dots, for a crowded bell-shaped spread', () => {
    const xs = bell(900).map((v) => 40 + v * 700);
    const y = beeswarm(xs, 3);
    expect(overlaps(xs, y, 3)).toBe(0);
    // dots near the middle (where it is crowded) are stacked, those in the tails stay on the line
    const centre = xs
      .map((x, i) => [x, Math.abs(y[i]!)] as const)
      .filter(([x]) => Math.abs(x - 390) < 40);
    expect(Math.max(...centre.map(([, h]) => h))).toBeGreaterThan(6);
  });

  it('is deterministic: the same scores give the same picture, whatever order they arrive in', () => {
    const xs = bell(400).map((v) => v * 600);
    const a = beeswarm(xs, 2.5);
    const b = beeswarm(xs, 2.5);
    expect(Array.from(a)).toEqual(Array.from(b));
    // the same dots given in another order land on the same spots (the order of x decides, ties by input order)
    const reversed = xs.slice().reverse();
    const c = beeswarm(reversed, 2.5);
    const spots = (x: number[], y: Float64Array) =>
      x.map((v, i) => `${v.toFixed(6)}:${y[i]!.toFixed(6)}`).sort();
    expect(spots(reversed, c)).toEqual(spots(xs, a));
  });

  it('keeps the swarm balanced above and below the line', () => {
    const xs = bell(600).map((v) => v * 600);
    const y = beeswarm(xs, 3);
    const up = Array.from(y).filter((v) => v > 0).length;
    const down = Array.from(y).filter((v) => v < 0).length;
    expect(Math.abs(up - down)).toBeLessThan(0.1 * xs.length);
  });

  it('copes with nothing at all and with equal scores', () => {
    expect(beeswarm([], 3)).toHaveLength(0);
    const y = beeswarm(new Array(30).fill(7), 2);
    expect(overlaps(new Array(30).fill(7), y, 2)).toBe(0);
  });
});

describe('the dense layout', () => {
  it('snaps to columns one dot wide and never overlaps', () => {
    const xs = bell(6000).map((v) => 20 + v * 800);
    const { x, y } = columnSwarm(xs, 1.25, 20);
    expect(overlaps(x, y, 1.25)).toBe(0);
    for (let i = 0; i < xs.length; i++)
      expect(Math.abs(x[i]! - xs[i]!)).toBeLessThanOrEqual(1.25 + 1e-9);
  });

  it('is deterministic', () => {
    const xs = bell(2500).map((v) => v * 500);
    const a = columnSwarm(xs, 1, 0);
    const b = columnSwarm(xs, 1, 0);
    expect(Array.from(a.y)).toEqual(Array.from(b.y));
    expect(Array.from(a.x)).toEqual(Array.from(b.x));
  });
});

describe('layoutSwarm', () => {
  it('uses the exact swarm for a few thousand dots at most, the dense one beyond', () => {
    const few = layoutSwarm(
      bell(300).map((v) => v * 700),
      { maxHalf: 150 },
    );
    expect(few.mode).toBe('exact');
    const many = layoutSwarm(
      bell(EXACT_MAX + 500).map((v) => v * 700),
      { maxHalf: 150 },
    );
    expect(many.mode).toBe('columns');
  });

  it('shrinks the dots until the swarm fits, and no two ever overlap', () => {
    for (const n of [200, 1500, 4000, 12000]) {
      const xs = bell(n, n).map((v) => 30 + v * 720);
      const s = layoutSwarm(xs, { maxHalf: 120, x0: 30 });
      expect(s.half).toBeLessThanOrEqual(120 + 1e-9);
      expect(overlaps(s.x, s.y, s.r), `n=${n}`).toBe(0);
      expect(s.r).toBeGreaterThan(0.5);
    }
  });

  it('keeps big dots when there is room, and says how tall it came out', () => {
    const s = layoutSwarm([10, 200, 400], { maxHalf: 80 });
    expect(s.r).toBe(3.5);
    expect(s.half).toBe(3.5);
  });

  it('is deterministic end to end', () => {
    const xs = bell(1000, 9).map((v) => v * 600);
    const a = layoutSwarm(xs, { maxHalf: 100 });
    const b = layoutSwarm(xs, { maxHalf: 100 });
    expect(a.r).toBe(b.r);
    expect(Array.from(a.y)).toEqual(Array.from(b.y));
  });
});

describe('finding the dot under the pointer', () => {
  it('returns the nearest dot within reach, ties to the lower index, or -1', () => {
    const x = [10, 40, 41, 200];
    const y = [10, 10, 10, 90];
    const grid = new DotGrid(x, y);
    expect(grid.nearest(11, 11, 8)).toBe(0);
    expect(grid.nearest(40.5, 10, 8)).toBe(1);
    expect(grid.nearest(100, 50, 8)).toBe(-1);
    expect(grid.nearest(198, 92, 8)).toBe(3);
  });

  it('agrees with a plain search', () => {
    const xs = sequence(400, 4).map((v) => v * 300);
    const ys = sequence(400, 5).map((v) => v * 120);
    const grid = new DotGrid(xs, ys);
    for (const [px, py] of [
      [50, 50],
      [150, 20],
      [290, 110],
      [0, 0],
    ] as const) {
      let best = -1;
      let bd = 12 * 12;
      xs.forEach((x, i) => {
        const d = (x - px) ** 2 + (ys[i]! - py) ** 2;
        if (d < bd) {
          bd = d;
          best = i;
        }
      });
      expect(grid.nearest(px, py, 12)).toBe(best);
    }
  });
});

describe('the strip scale', () => {
  it('pads the range a little, and copes with equal or missing scores', () => {
    const r = strip([0, 1]);
    expect(r.lo).toBeLessThan(0);
    expect(r.hi).toBeGreaterThan(1);
    expect(strip([0.5, 0.5]).hi - strip([0.5, 0.5]).lo).toBeGreaterThan(0);
    expect(strip([])).toEqual({ lo: 0, hi: 1 });
    expect(strip([Number.NaN, 2, 4]).lo).toBeLessThan(2);
  });
});
