// The word-state system: exactly one treatment per word, decided in buildDecorations (see compose.css).
import { Editor } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { buildDocJson } from '../../../src/features/compose/editor/doc';
import {
  buildDecorations,
  composeExtensions,
} from '../../../src/features/compose/editor/extensions';
import type { MarksMeta } from '../../../src/features/compose/editor/extensions';
import { MARK_DEFAULTS, LIGHT_CONTEXT } from '../../../src/features/compose/effects';

// "grey harbour lantern" -> grey 0-4, harbour 5-12, lantern 13-20
const TEXT = 'grey harbour lantern';
const GREY = { start: 0, end: 4 };
const HARBOUR = { start: 5, end: 12 };

function classesOver(meta: Partial<MarksMeta>): string[][] {
  const editor = new Editor({
    extensions: composeExtensions(
      () => undefined,
      () => undefined,
    ),
    content: buildDocJson(TEXT, 0, [], 18, 'left'),
  });
  const full: MarksMeta = {
    marks: [],
    effect: MARK_DEFAULTS.underline,
    context: LIGHT_CONTEXT,
    breakLens: [1],
    base: 0,
    focus: null,
    pending: [],
    hover: null,
    ...meta,
  };
  const set = buildDecorations(editor.state.doc, full);
  const out: string[][] = [];
  // For each character, the word-state classes of every decoration that covers it.
  for (let c = 0; c < TEXT.length; c++) {
    const pos = c + 1;
    out.push(
      set
        .find(pos, pos + 1)
        .map(
          (d) => (d as unknown as { type: { attrs: { class?: string } } }).type.attrs.class ?? '',
        )
        .filter((cls) => cls.includes('cmp-word')),
    );
  }
  editor.destroy();
  return out;
}

const mark = (r: { start: number; end: number }, index = 0) => ({
  ...r,
  original: 'x',
  current: 'y',
  index,
});

describe('word states: one treatment each', () => {
  it('a hovered plain word gets the hover underline and nothing else', () => {
    const c = classesOver({ hover: GREY });
    expect(c[1]).toEqual(['cmp-word cmp-word--hover']);
    expect(c[8]).toEqual([]);
  });

  it('a hovered changed word keeps its effect only (no hover decoration on top)', () => {
    const c = classesOver({ marks: [mark(HARBOUR)], hover: HARBOUR });
    expect(c[8]).toEqual([]);
  });

  it('the active word carries only the keyboard marker: no box and no ring class', () => {
    const c = classesOver({ focus: GREY });
    expect(c[1]).toEqual(['cmp-word cmp-word--focus']);
    expect(c[8]).toEqual([]);
  });

  it('the active word is not decorated differently on a click and on a changed word', () => {
    // The chosen effect alone paints a changed word: the marker adds a class, never a second treatment class.
    const c = classesOver({ marks: [mark(HARBOUR)], focus: HARBOUR });
    expect(c[8]).toEqual(['cmp-word cmp-word--focus']);
    expect(c.flat().some((cls) => cls.includes('--fx'))).toBe(false);
  });

  it('a hovered active plain word keeps its hover underline: focus adds no box to compete with it', () => {
    const c = classesOver({ focus: GREY, hover: GREY });
    expect(c[1]).toContain('cmp-word cmp-word--hover');
    expect(c[1]).toContain('cmp-word cmp-word--focus');
  });

  it('different words can be active and hovered at once', () => {
    const c = classesOver({ focus: GREY, hover: { start: 13, end: 20 } });
    expect(c[1]).toEqual(['cmp-word cmp-word--focus']);
    expect(c[15]).toEqual(['cmp-word cmp-word--hover']);
  });
});
