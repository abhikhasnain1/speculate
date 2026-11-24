// F74: "Fit text" shrinks overflowing text until it fits, and says so plainly when even the smallest size does not.
import { describe, expect, it } from 'vitest';
import { ptToU } from '../../../src/features/zines/model';
import {
  FIT_MIN_PT,
  READABLE_PT,
  planFitText,
  planPassageLimit,
} from '../../../src/features/zines/studio/fitText';

const PAGE_W = 69; // mm: an 8-page mini zine
const frame = (over: Record<string, unknown> = {}) =>
  ({ fit: 'fixed', size: ptToU(9, PAGE_W), min_size: null, max_size: null, ...over }) as never;

describe('planFitText', () => {
  it('picks the largest size at which the text fits', () => {
    const limit = ptToU(5.3, PAGE_W);
    const plan = planFitText(frame(), PAGE_W, (u) => u <= limit);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.changed).toBe(true);
    const size = (plan.patch as { size: number }).size;
    expect(size).toBeLessThanOrEqual(limit);
    expect(size).toBeGreaterThan(limit - 0.06);
    expect(plan.sizePt).toBeGreaterThan(5.1);
    expect(plan.sizePt).toBeLessThanOrEqual(5.3);
  });

  it('says so when even the smallest size does not fit', () => {
    const plan = planFitText(frame(), PAGE_W, () => false);
    expect(plan).toEqual({ ok: false, minPt: FIT_MIN_PT });
    const tooBig = planFitText(frame(), PAGE_W, (u) => u <= ptToU(FIT_MIN_PT - 1, PAGE_W));
    expect(tooBig.ok).toBe(false);
  });

  it('never goes below the smallest size', () => {
    const plan = planFitText(frame(), PAGE_W, (u) => u <= ptToU(FIT_MIN_PT, PAGE_W) + 1e-6);
    expect(plan.ok).toBe(true);
    if (plan.ok) expect(plan.sizePt).toBeGreaterThanOrEqual(FIT_MIN_PT - 0.1);
  });

  it('an auto-fit frame gets a lower smallest size, and keeps its largest', () => {
    const plan = planFitText(
      frame({ fit: 'auto', max_size: ptToU(9, PAGE_W), min_size: ptToU(7, PAGE_W) }),
      PAGE_W,
      (u) => u <= ptToU(5, PAGE_W),
    );
    expect(plan.ok).toBe(true);
    if (plan.ok) expect(Object.keys(plan.patch)).toEqual(['min_size']);
  });

  it('text that already fits changes nothing worth changing', () => {
    const plan = planFitText(frame(), PAGE_W, () => true);
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.sizePt).toBeCloseTo(9, 0);
      expect(plan.changed).toBe(false); // nothing to change: the overflow mark was out of date
      expect(plan.patch).toEqual({});
    }
  });
});

describe('planPassageLimit: a group that cannot fit even at the smallest size', () => {
  // each passage takes 1.6 u of height at 1 u of text size; the frame is 40 u tall
  const fitsWith = (n: number, u: number) => n * 1.6 * u <= 40;

  it('finds how many passages fit at a readable size, and the largest size they fit at', () => {
    const plan = planPassageLimit(frame(), PAGE_W, 40, fitsWith);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const readable = ptToU(READABLE_PT, PAGE_W);
    // at the readable size, floor(40 / (1.6 * readable)) passages fit
    expect(plan.count).toBe(Math.floor(40 / (1.6 * readable)));
    expect(plan.count).toBeLessThan(40);
    expect((plan.patch as { limit: number }).limit).toBe(plan.count);
    // the passages that are kept are set as large as they can be (never above the frame's own size)
    const size = (plan.patch as { size: number }).size;
    expect(fitsWith(plan.count, size)).toBe(true);
    expect(size).toBeGreaterThanOrEqual(readable - 1e-6);
    expect(plan.sizePt).toBeGreaterThanOrEqual(READABLE_PT - 0.05);
  });

  it('keeps an auto-fit frame auto-fit: it lowers the smallest size', () => {
    const plan = planPassageLimit(
      frame({ fit: 'auto', max_size: ptToU(9, PAGE_W), min_size: ptToU(8, PAGE_W) }),
      PAGE_W,
      40,
      fitsWith,
    );
    expect(plan.ok).toBe(true);
    if (plan.ok) expect(Object.keys(plan.patch).sort()).toEqual(['limit', 'min_size']);
  });

  it('goes down to the smallest size when not even one passage fits at a readable one', () => {
    const tall = (n: number, u: number) => n * 40 * u <= 40 * ptToU(5, PAGE_W);
    const plan = planPassageLimit(frame(), PAGE_W, 10, tall);
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.count).toBe(1);
      expect(plan.sizePt).toBeLessThanOrEqual(5.05);
      expect(plan.sizePt).toBeGreaterThanOrEqual(FIT_MIN_PT - 0.05);
    }
  });

  it('says so when not even one passage fits at the smallest size', () => {
    expect(planPassageLimit(frame(), PAGE_W, 10, () => false)).toEqual({ ok: false });
  });

  it('has nothing to offer for a single passage', () => {
    expect(planPassageLimit(frame(), PAGE_W, 1, () => false)).toEqual({ ok: false });
  });
});
