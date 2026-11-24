// Wave 4, package D (item 14): the cover's rule line clears the subtitle, whatever its length.
import { describe, expect, it } from 'vitest';
import { expandLayout } from '../../../src/features/zines/layouts';
import type { Frame, ShapeFrame, TextFrame } from '../../../src/features/zines/model';
import { withCoverRule } from '../../../src/features/zines/studio/coverRule';

const ZINE = { riso: { enabled: false, inks: [], paper: '#F7F3EA' } };
let n = 0;
const cover = (w: number, h: number, sub: string): Frame[] =>
  expandLayout('cover', w, h, { title: 'The Machine Tyger', subtitle: sub }, (p) => `${p}_${n++}`);

describe('cover rule', () => {
  it.each([
    ['one line', 'William Blake, reworked'],
    ['two lines', 'William Blake, reworked with words from science fiction'],
    [
      'three lines',
      'William Blake, reworked with words from science fiction, leaning toward machines and the night sky over the mill',
    ],
  ])('sits between the title and the subtitle (%s)', (_name, sub) => {
    for (const [w, h] of [
      [69, 94.5],
      [105, 148],
      [148, 210],
    ] as const) {
      const out = withCoverRule(cover(w, h, sub), ZINE);
      const title = out.find((f) => f.name === 'Title') as TextFrame;
      const subtitle = out.find((f) => f.name === 'Subtitle') as TextFrame;
      const rule = out.find((f) => f.type === 'shape') as ShapeFrame;
      expect(rule.kind).toBe('line');
      const titleBottom = title.box.y + title.box.h;
      // The rule is below the title box and above the subtitle's first line (the subtitle grows downwards from its top).
      expect(rule.box.y).toBeGreaterThan(titleBottom);
      expect(subtitle.box.y).toBeGreaterThan(rule.box.y + 0.015);
      // The subtitle keeps its bottom edge, so the page below it is as it was.
      const before = cover(w, h, sub).find((f) => f.name === 'Subtitle')!;
      expect(subtitle.box.y + subtitle.box.h).toBeCloseTo(before.box.y + before.box.h, 6);
    }
  });
  it('leaves a subtitle the creator already placed lower alone', () => {
    const frames = cover(69, 94.5, 'x').map((f) =>
      f.name === 'Subtitle' ? { ...f, box: { ...f.box, y: 0.8, h: 0.1 } } : f,
    );
    const out = withCoverRule(frames, ZINE);
    expect(out.find((f) => f.name === 'Subtitle')!.box).toEqual({
      ...frames.find((f) => f.name === 'Subtitle')!.box,
    });
  });
  it('takes the first ink of a riso zine', () => {
    const out = withCoverRule(cover(69, 94.5, 'x'), {
      riso: { enabled: true, inks: ['blue'], paper: '#fff' },
    } as never);
    expect((out.find((f) => f.type === 'shape') as ShapeFrame).stroke).toEqual({
      ink: 'blue',
      tint: 100,
    });
  });
});
