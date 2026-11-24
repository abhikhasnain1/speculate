// R9 B2: how a Context frame groups and shows what was replaced.
import { describe, expect, it } from 'vitest';
import {
  CONTEXT_PART_DEFAULTS,
  contextUnits,
  numbersShown,
  paragraphSpans,
  partFlags,
} from '../../../src/features/zines/contextDisplay';
import { migrateFrame, newCompContextFrame } from '../../../src/features/zines/model';
import type { CompContextFrame, Frame } from '../../../src/features/zines/model';
import { describeLayouts, expandLayout } from '../../../src/features/zines/layouts';

const text = 'The cold lamp hums. A quiet moon rises.\n\nSecond stanza here.';
const mark = (start: number, original: string, current: string, index: number) => ({
  start,
  end: start + current.length,
  original,
  current,
  index,
});
const doc = {
  text,
  marks: [
    mark(4, 'bitter', 'cold', 0),
    mark(20, 'old', 'quiet', 1),
    mark(46, 'third', 'stanza', 2),
  ],
};

describe('paragraphSpans', () => {
  it('splits at blank lines and trims', () => {
    expect(paragraphSpans(text).map((s) => text.slice(s.start, s.end))).toEqual([
      'The cold lamp hums. A quiet moon rises.',
      'Second stanza here.',
    ]);
    expect(paragraphSpans('one\ntwo')).toEqual([{ start: 0, end: 7 }]);
    expect(paragraphSpans('')).toEqual([]);
  });
});

describe('contextUnits', () => {
  it('word: one row per replaced word, in reading order', () => {
    const u = contextUnits(doc, 'word');
    expect(u.map((x) => x.entries.map((e) => e.original))).toEqual([
      ['bitter'],
      ['old'],
      ['third'],
    ]);
    expect(u.map((x) => x.start)).toEqual([4, 20, 46]);
  });
  it('sentence: the originals of each sentence on one row; sentences with no change are skipped', () => {
    const u = contextUnits(doc, 'sentence');
    expect(u.map((x) => x.entries.map((e) => e.original))).toEqual([
      ['bitter'],
      ['old'],
      ['third'],
    ]);
    expect(u.map((x) => x.label)).toEqual(['Sentence 1', 'Sentence 2', 'Sentence 3']);
  });
  it('paragraph: grouped per stanza', () => {
    const u = contextUnits(doc, 'paragraph');
    expect(u.map((x) => x.entries.map((e) => e.original))).toEqual([['bitter', 'old'], ['third']]);
    expect(u.map((x) => x.label)).toEqual(['Stanza 1', 'Stanza 2']);
    expect(u[0]!.start).toBe(0);
    expect(u[1]!.start).toBe(41);
  });
});

describe('part flags', () => {
  const f = newCompContextFrame({ x: 0, y: 0, w: 0.3, h: 0.4 }, 'c1');
  it('default look: only the original words, wearing the composition effect', () => {
    expect(f.grouping).toBe('sentence');
    const p = partFlags(f, false);
    expect(p).toMatchObject({
      number: false,
      original: true,
      strike: false,
      arrow: false,
      replacement: false,
      source: false,
      label: false,
    });
    expect(CONTEXT_PART_DEFAULTS.show_number).toBe('auto');
  });
  it('numbers come on by themselves when the composition shows citation numbers', () => {
    expect(partFlags(f, true).number).toBe(true);
    expect(partFlags({ ...f, show_number: false }, true).number).toBe(false);
    expect(partFlags({ ...f, show_number: true }, false).number).toBe(true);
    expect(numbersShown('cite_sup')).toBe(true);
    expect(numbersShown('cite_sub')).toBe(true);
    expect(numbersShown('underline')).toBe(false);
  });
});

describe('older Context frames', () => {
  it('gain the new fields without losing anything', () => {
    const old = {
      ...newCompContextFrame({ x: 0, y: 0, w: 0.3, h: 0.4 }, 'c1'),
      view: 'sentences',
      align: false,
    } as unknown as Record<string, unknown>;
    for (const k of Object.keys(CONTEXT_PART_DEFAULTS)) delete old[k];
    for (const k of ['grouping']) delete old[k];
    const m = migrateFrame(old as unknown as Frame) as CompContextFrame;
    expect(m.view).toBe('replaced');
    expect(m.grouping).toBe('sentence');
    expect(m.show_label).toBe(true); // the old sentence view was labelled
    expect(m.align).toBe(false);
    expect(m.show_meta).toBe(true);
    expect(m.part_styles).toEqual({});
    expect(migrateFrame(m)).toBe(m);
  });
});

describe('layouts', () => {
  it('"context" is a composition with its linked Context frame beside it; the paragraph group is its own layout', () => {
    const ids = describeLayouts(105, 148).map((l) => l.id);
    expect(ids).toContain('paragraph_group');
    expect(ids).toContain('context');
    const [comp, ctx] = expandLayout('context', 105, 148, { variant_id: 'v1', revision: 2 });
    expect(comp!.type).toBe('composition');
    expect(ctx!.type).toBe('comp_context');
    expect((ctx as CompContextFrame).composition_id).toBe(comp!.id);
    expect(comp!.box.x + comp!.box.w).toBeLessThanOrEqual(ctx!.box.x);
    expect((ctx as CompContextFrame).size).toBe((comp as { size: number }).size);
    expect(expandLayout('paragraph_group', 105, 148)[0]!.type).toBe('context');
  });
});
