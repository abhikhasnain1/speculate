import { describe, expect, it } from 'vitest';
import {
  LIGHT_CONTEXT,
  MARK_DEFAULTS,
  markParts,
  passageParts,
  PASSAGE_DEFAULTS,
  pxLength,
  runStyle,
} from '../../../src/features/compose/effects';
import type { MarkEffect, MarkLike } from '../../../src/features/compose/effects';

const mark: MarkLike = { start: 0, end: 4, original: 'a', current: 'b', index: 3 };
const riso: MarkEffect = { ...MARK_DEFAULTS.riso_overprint, misX: 3, misY: 2, roughness: 0.5 };

describe('effects scale with the text (em mode)', () => {
  it('Compose (no emBase) keeps plain px, as before', () => {
    const v = markParts(mark, riso, LIGHT_CONTEXT).vars;
    expect(v['--fx-dx']).toBe('3px');
    expect(v['--fx-dy']).toBe('2px');
    expect(v['--fx-rr']).toMatch(/px/);
    expect(pxLength(3)).toBe('3px');
  });
  it('a zine frame gets the same ratio in em of its own text', () => {
    const v = markParts(mark, riso, LIGHT_CONTEXT, 18).vars;
    expect(v['--fx-dx']).toBe(`${Math.round((3 / 18) * 10000) / 10000}em`);
    expect(v['--fx-dy']).toBe(`${Math.round((2 / 18) * 10000) / 10000}em`);
    expect(v['--fx-rr']).not.toMatch(/px/);
  });
  it('covers underline, border, shadow, wobble, radius and passages', () => {
    const u = markParts(
      mark,
      { ...MARK_DEFAULTS.underline, thickness: 2, offset: 4, wobble: 1 },
      LIGHT_CONTEXT,
      20,
    ).vars;
    expect(u['--fx-thick']).toBe('0.1em');
    expect(u['--fx-off']).toBe('0.2em');
    expect(u['--fx-wob']).toMatch(/em$/);
    const b = markParts(
      mark,
      { ...MARK_DEFAULTS.rounded, borderWidth: 2, borderStyle: 'solid', shadow: 4, radius: 6 },
      LIGHT_CONTEXT,
      20,
    ).vars;
    expect(b['--fx-bw']).toBe('0.1em');
    expect(b['--fx-shadow']).toMatch(/^0 0\.05em 0\.2em /);
    expect(b['--fx-radius']).toBe('0.3em');
    const line = markParts(
      mark,
      { ...MARK_DEFAULTS.underline, misX: 2, misY: 1 },
      LIGHT_CONTEXT,
      20,
    ).vars;
    expect(line['--fx-tshadow']).toMatch(/^0\.1em 0\.05em/);
    const p = passageParts(
      { start: 0, end: 1, kind: 'source' },
      { ...PASSAGE_DEFAULTS, theme: 'outline', thickness: 3 },
      LIGHT_CONTEXT,
      30,
    );
    expect(p.vars['--fx-pthick']).toBe('0.1em');
    expect(
      passageParts(
        { start: 0, end: 1, kind: 'source' },
        { ...PASSAGE_DEFAULTS, theme: 'outline' },
        LIGHT_CONTEXT,
      ).vars['--fx-pthick'],
    ).toMatch(/px$/);
  });
  it('run size steps are em of the frame text in a zine, px in Compose', () => {
    expect(runStyle({ size_step: 2 }, 18).fontSize).toMatch(/px$/);
    const rel = runStyle({ size_step: 2 }, 18, true).fontSize as string;
    expect(rel).toMatch(/em$/);
    expect(parseFloat(rel)).toBeCloseTo(23 / 18, 3);
  });
});
