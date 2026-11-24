import { describe, expect, it } from 'vitest';
import {
  blankPage,
  migrateFrame,
  migratePages,
  newCompContextFrame,
  newCompositionFrame,
  newContextFrame,
  newShapeFrame,
  FRAME_LABEL,
} from '../../../src/features/zines/model';
import type {
  CompositionFrame,
  ContextFrame,
  Frame,
  Page,
} from '../../../src/features/zines/model';
import {
  contextBoxBeside,
  contextsOf,
  findComposition,
  linkedWith,
  relinkCopies,
  repairLinks,
} from '../../../src/features/zines/contextLinks';
import {
  contextEntries,
  layoutRows,
  passagesUsed,
  sentenceContext,
  sentenceSpans,
  standsBeside,
} from '../../../src/features/zines/compositionContext';
import {
  sentenceContext as composeSentenceContext,
  sentenceSpans as composeSentenceSpans,
} from '../../../src/features/compose/effects';
import * as ops from '../../../src/features/zines/ops';

const box = { x: 0.1, y: 0.1, w: 0.4, h: 0.5 };
const page = (frames: Frame[], id = 'p'): Page => ({ ...blankPage(id), frames });
const comp = (id: string): CompositionFrame => ({ ...newCompositionFrame(box), id });

describe('model migration', () => {
  it('renames the old Context category to Paragraph group, and keeps a name the creator chose', () => {
    const legacy: ContextFrame = { ...newContextFrame(box), name: 'Context' };
    expect(migrateFrame(legacy)).toMatchObject({ type: 'context', name: 'Paragraph group' });
    const custom = { ...legacy, name: 'My passages' };
    expect(migrateFrame(custom)).toBe(custom);
    expect(FRAME_LABEL.context).toBe('Paragraph group');
    expect(FRAME_LABEL.comp_context).toBe('Context');
  });
  it('gives a composition saved before Context frames the show-context switch, losing nothing', () => {
    const { shows: _s, context_view: _v, ...old } = comp('c1');
    void _s;
    void _v;
    const m = migrateFrame(old as unknown as Frame) as CompositionFrame;
    expect(m.shows).toBe('composition');
    expect(m.context_view).toBe('replaced');
    expect(m.variant_id).toBe(old.variant_id);
    expect(m.box).toEqual(old.box);
    expect(m.replaced_words).toBe(old.replaced_words);
  });
  it('keeps the metadata switches of a composition made before Context frames, and defaults the new ones off', () => {
    const {
      shows: _s,
      context_view: _v,
      ...old
    } = {
      ...comp('c1'),
      show_title: false,
      show_marks: false,
      show_author: true,
      show_source: true,
      replaced_words: true,
    };
    void _s;
    void _v;
    const m = migrateFrame(old as unknown as Frame) as CompositionFrame;
    expect([m.show_title, m.show_marks, m.show_author, m.show_source, m.replaced_words]).toEqual([
      false,
      false,
      true,
      true,
      true,
    ]);
    expect([m.shows, m.context_view]).toEqual(['composition', 'replaced']);
    // and a frame that has neither switch kept as a missing flag (the renderers read it as off), never turned on
    const { show_author: _a, show_source: _o, ...older } = old;
    void _a;
    void _o;
    const m2 = migrateFrame(older as unknown as Frame) as CompositionFrame;
    expect(m2.show_author ?? false).toBe(false);
    expect(m2.show_source ?? false).toBe(false);
  });
  it('a current zine is returned as it is (no copy, no churn)', () => {
    const pages = [
      page([comp('c1'), newCompContextFrame(box, 'c1'), newShapeFrame(box, 'rect', '#000')]),
    ];
    expect(migratePages(pages)).toBe(pages);
  });
  it('migrates every page and keeps the untouched ones', () => {
    const legacy = { ...newContextFrame(box), name: 'Context' };
    const a = page([legacy], 'a');
    const b = page([], 'b');
    const out = migratePages([a, b]);
    expect(out[0]!.frames[0]).toMatchObject({ name: 'Paragraph group', id: legacy.id });
    expect(out[1]).toBe(b);
  });
});

describe('link maintenance', () => {
  const c = comp('c1');
  const x = newCompContextFrame(box, 'c1');
  it('finds both ends from either frame, across pages', () => {
    const pages = [page([c], 'a'), page([x], 'b')];
    expect(findComposition(pages, 'c1')).toMatchObject({ pageIndex: 0 });
    expect(contextsOf(pages, 'c1').map((l) => [l.frame.id, l.pageIndex])).toEqual([[x.id, 1]]);
    expect(linkedWith(pages, c).map((f) => f.id)).toEqual([x.id]);
    expect(linkedWith(pages, x).map((f) => f.id)).toEqual(['c1']);
    expect(linkedWith(pages, newShapeFrame(box, 'rect', '#000'))).toEqual([]);
  });
  it('deleting the composition unlinks its Context frames instead of leaving them dangling', () => {
    const pages = [page([c, x])];
    const after = repairLinks(pages.map((p) => ops.removeFrames(p, ['c1'])));
    expect(after[0]!.frames[0]).toMatchObject({ type: 'comp_context', composition_id: null });
  });
  it('a context frame that is not pointing at a composition is unlinked, and a healthy zine is untouched', () => {
    const pages = [page([c, x])];
    expect(repairLinks(pages)).toBe(pages);
    const pointingAtShape = newCompContextFrame(box, 'shape1');
    const withShape = [page([newShapeFrame(box, 'rect', '#000'), pointingAtShape])];
    expect(repairLinks(withShape)[0]!.frames[1]).toMatchObject({ composition_id: null });
  });
  it('duplicating a page keeps each pair together', () => {
    const dup = ops.duplicatePage(page([c, x]));
    const nc = dup.frames.find((f) => f.type === 'composition')!;
    const nx = dup.frames.find((f) => f.type === 'comp_context')!;
    expect(nc.id).not.toBe('c1');
    expect(nx.type === 'comp_context' && nx.composition_id).toBe(nc.id);
  });
  it('duplicating or pasting only the Context frame keeps it on the original composition', () => {
    const p = page([c, x]);
    const d = ops.duplicateFrames(p, [x.id]);
    const copy = d.page.frames.find((f) => f.id === d.ids[0])!;
    expect(copy.type === 'comp_context' && copy.composition_id).toBe('c1');
    const pasted = ops.pasteFrames(page([]), [x]);
    expect(
      pasted.page.frames[0]!.type === 'comp_context' &&
        (pasted.page.frames[0] as { composition_id: string }).composition_id,
    ).toBe('c1');
  });
  it('relinkCopies only follows frames copied together', () => {
    const copies = [{ ...x }];
    expect(relinkCopies(copies, new Map([['zz', 'yy']]))[0]).toBe(copies[0]);
    expect(
      (relinkCopies(copies, new Map([['c1', 'c9']]))[0] as { composition_id: string })
        .composition_id,
    ).toBe('c9');
  });
  it('places a new Context frame beside its composition, level with it, and inside the page', () => {
    const b = contextBoxBeside({ x: 0.08, y: 0.1, w: 0.4, h: 0.6 }, { w: 105, h: 148 });
    expect(b.x).toBeGreaterThan(0.48);
    expect(b.y).toBe(0.1);
    expect(b.x + b.w).toBeLessThanOrEqual(1.05);
    const wide = contextBoxBeside({ x: 0.08, y: 0.1, w: 0.84, h: 0.4 }, { w: 105, h: 148 });
    expect(wide.y).toBeGreaterThan(0.5); // no room at the sides: below
    expect(standsBeside({ x: 0.08, y: 0.1, w: 0.4, h: 0.6 }, b)).toBe(true);
    expect(
      standsBeside({ x: 0.08, y: 0.1, w: 0.4, h: 0.6 }, { x: 0.1, y: 0.1, w: 0.4, h: 0.6 }),
    ).toBe(false);
  });
});

const text = 'The sea is quiet. Gulls cry above the harbour! A lantern keeps watch.\n\nSalt wind.';
const at = (word: string, from = 0) => text.indexOf(word, from);
const mark = (current: string, original: string, index: number, chunk: string | null = 'ch1') => ({
  start: at(current),
  end: at(current) + current.length,
  original,
  current,
  index,
  chunk_id: chunk,
  group_id: 'g1',
  chunk_char_start: 4,
  chunk_char_end: 4 + current.length,
});
const doc = {
  text,
  marks: [
    mark('lantern', 'light', 4),
    mark('quiet', 'loud', 0),
    mark('Gulls', 'Birds', 2, 'ch2'),
    mark('Salt', 'Cold', 7, null),
  ],
};

describe('sentence context', () => {
  it('is the one implementation Compose prints its citation numbers with', () => {
    expect(sentenceContext).toBe(composeSentenceContext);
    expect(sentenceSpans).toBe(composeSentenceSpans);
    const printed = composeSentenceContext(doc).flatMap((s) => s.citations.map((c) => c.number));
    expect(contextEntries(doc).map((e) => e.number)).toEqual(printed);
    expect(contextEntries(doc).map((e) => e.number)).toEqual(
      doc.marks.map((m) => m.index + 1).sort((a, b) => a - b),
    );
  });
  it('splits sentences at . ! ? and at blank lines', () => {
    expect(sentenceSpans(text).map((s) => text.slice(s.start, s.end))).toEqual([
      'The sea is quiet.',
      'Gulls cry above the harbour!',
      'A lantern keeps watch.',
      'Salt wind.',
    ]);
    expect(sentenceSpans('no punctuation at all')).toEqual([{ start: 0, end: 21 }]);
    expect(sentenceSpans('')).toEqual([]);
  });
  it('lists replaced words in reading order with the number printed in the composition', () => {
    const e = contextEntries(doc);
    expect(e.map((x) => [x.number, x.original, x.replacement])).toEqual([
      [1, 'loud', 'quiet'],
      [3, 'Birds', 'Gulls'],
      [5, 'light', 'lantern'],
      [8, 'Cold', 'Salt'],
    ]);
    expect(e[0]!.passage).toEqual({ chunkId: 'ch1', groupId: 'g1', start: 4, end: 9 });
    expect(e[3]!.passage).toBeUndefined();
  });
  it('gives each sentence its own numbers, and keeps sentences with none', () => {
    const s = sentenceContext(doc);
    expect(s.map((x) => x.citations.map((e) => e.number))).toEqual([[1], [3], [5], [8]]);
    const sparse = sentenceContext({ text, marks: [doc.marks[1]!] });
    expect(sparse.map((x) => x.citations.length)).toEqual([1, 0, 0, 0]);
    expect(sparse[2]!.text).toBe('A lantern keeps watch.');
  });
  it('ignores marks outside the text', () => {
    expect(
      contextEntries({
        text: 'abc',
        marks: [{ start: 2, end: 9, original: 'x', current: 'y', index: 0 }],
      }),
    ).toEqual([]);
  });
  it('groups the cited passages once each, with every tracked word to highlight', () => {
    const p = passagesUsed({
      text,
      marks: [doc.marks[0]!, { ...doc.marks[1]!, chunk_id: 'ch1' }, doc.marks[2]!],
    });
    expect(p.map((x) => [x.chunkId, x.marks.map((m) => m.number)])).toEqual([
      ['ch1', [1, 5]],
      ['ch2', [3]],
    ]);
  });
});

describe('aligning sentence rows with their sentences', () => {
  it('puts each row level with its sentence when there is room', () => {
    expect(layoutRows([0, 40, 90], [20, 20, 20], 2).tops).toEqual([0, 40, 90]);
  });
  it('pushes a row down by the least that clears the one above, and the rest follow', () => {
    const r = layoutRows([0, 10, 12, 80], [30, 30, 10, 10], 2);
    expect(r.tops).toEqual([0, 32, 64, 80]);
    expect(r.bottom).toBe(90);
  });
  it('never moves a row above its sentence and handles no rows', () => {
    expect(layoutRows([5, 5], [1, 1], 0).tops).toEqual([5, 6]);
    expect(layoutRows([], [], 2)).toEqual({ tops: [], bottom: 0 });
  });
  it('line spacing changes follow: taller rows (bigger font) push further, shorter ones line up again', () => {
    const tall = layoutRows([0, 20, 40], [30, 30, 30], 4).tops;
    const short = layoutRows([0, 20, 40], [10, 10, 10], 4).tops;
    expect(tall).toEqual([0, 34, 68]);
    expect(short).toEqual([0, 20, 40]);
  });
});
