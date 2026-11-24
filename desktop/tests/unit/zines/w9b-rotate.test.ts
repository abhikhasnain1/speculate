import { describe, expect, it } from 'vitest';
import { newShapeFrame, blankPage } from '../../../src/features/zines/model';
import { rotateFrames } from '../../../src/features/zines/ops';

const MM = { w: 100, h: 200 };
const frame = (id: string, x: number, y: number, w: number, h: number) => ({
  ...newShapeFrame({ x, y, w, h }, 'rect', '#111111'),
  id,
});

describe('rotateFrames', () => {
  it('turns frames together about the middle of the group', () => {
    const page = {
      ...blankPage(),
      frames: [frame('a', 0.1, 0.45, 0.2, 0.1), frame('b', 0.7, 0.45, 0.2, 0.1)],
    };
    const out = rotateFrames(page, ['a', 'b'], 90, MM);
    const [a, b] = out.frames;
    expect(a!.rotation).toBe(90);
    expect(b!.rotation).toBe(90);
    // group middle is (50, 100) mm; a quarter turn puts the frames above and below it
    const mid = (f: typeof a) => ({
      x: (f!.box.x + f!.box.w / 2) * MM.w,
      y: (f!.box.y + f!.box.h / 2) * MM.h,
    });
    expect(mid(a).x).toBeCloseTo(50, 0);
    expect(mid(b).x).toBeCloseTo(50, 0);
    expect(Math.abs(mid(a).y - mid(b).y)).toBeCloseTo(60, 0);
  });

  it('leaves locked frames and an angle of 0 alone', () => {
    const locked = { ...frame('a', 0.1, 0.1, 0.2, 0.1), locked: true };
    const page = { ...blankPage(), frames: [locked, frame('b', 0.5, 0.5, 0.2, 0.1)] };
    expect(rotateFrames(page, ['a', 'b'], 0, MM)).toBe(page);
    const out = rotateFrames(page, ['a', 'b'], 30, MM);
    expect(out.frames[0]).toBe(locked);
    expect(out.frames[1]!.rotation).toBe(30);
  });

  it('wraps the angle into -180..180', () => {
    const page = { ...blankPage(), frames: [frame('a', 0.1, 0.1, 0.2, 0.1)] };
    const out = rotateFrames(rotateFrames(page, ['a'], 170, MM), ['a'], 20, MM);
    expect(out.frames[0]!.rotation).toBe(-170);
  });
});
