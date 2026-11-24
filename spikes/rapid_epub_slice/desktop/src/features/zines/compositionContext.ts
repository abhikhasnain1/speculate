// What happened in a composition, as the Context frame tells it: which words were replaced by which, from where, and in
// which sentence. Pure and DOM-free so it prints, tests and aligns the same everywhere.
//
// The sentences, their numbers and the source-passage references come from ONE place, `sentenceContext()` in
// `compose/effects/sentenceContext.ts`: the numbers the zine prints are the ones Compose prints beside the words. This
// file only adds the views a Context frame needs on top (every replaced word, the passages cited, row alignment).
import type { Mark } from '../compose/deps';
import { paragraphSpans, sentenceContext, sentenceSpans } from '../compose/effects';
import type { MarkLike, PassageRef, SentenceCitation, SentenceContext } from '../compose/effects';

export { paragraphSpans, sentenceContext, sentenceSpans };
export type { PassageRef, SentenceCitation, SentenceContext };

/** The part of a mark the context needs (a `Mark` from the engine fits). */
export type ContextMark = MarkLike & { change_id?: string };
export interface ContextDoc {
  /** The composition text this context describes (a frame's page of it). */
  text: string;
  /** Offsets of the marks are relative to `text`. */
  marks: readonly ContextMark[];
}

/** One replaced word as a Context row shows it: the citation as Compose prints it, with its passage. */
export type ContextEntry = SentenceCitation;

/** Every replaced word, in reading order (the "Replaced words" view): the citations of every sentence. */
export function contextEntries(doc: ContextDoc): ContextEntry[] {
  return sentenceContext(doc).flatMap((s) => s.citations);
}

/** The numbers of a composition as one line, "1 · 3 · 4", for a reader who only needs to find them. */
export function numbersOf(entries: readonly ContextEntry[]): number[] {
  return entries.map((e) => e.number);
}

/** The passages the marks cite, once each, in order of first use, with the offsets to highlight in each. */
export interface PassageUse {
  chunkId: string;
  groupId: string | null;
  marks: { number: number; start: number; end: number; replacement: string }[];
}
export function passagesUsed(doc: ContextDoc): PassageUse[] {
  const out = new Map<string, PassageUse>();
  for (const e of contextEntries(doc)) {
    if (!e.passage) continue;
    const use = out.get(e.passage.chunkId) ?? {
      chunkId: e.passage.chunkId,
      groupId: e.passage.groupId,
      marks: [],
    };
    use.marks.push({
      number: e.number,
      start: e.passage.start,
      end: e.passage.end,
      replacement: e.replacement,
    });
    out.set(e.passage.chunkId, use);
  }
  return [...out.values()];
}

/** The slice of a variant a frame shows: its page of the text, marks re-based to it. */
export function contextFromVariant(
  variant: { current_text: string; marks?: readonly Mark[] },
  page?: { char_start: number; char_end: number },
): ContextDoc {
  const start = page?.char_start ?? 0;
  const end = page?.char_end ?? variant.current_text.length;
  return {
    text: variant.current_text.slice(start, end),
    marks: (variant.marks ?? [])
      .filter((m) => m.start >= start && m.end <= end)
      .map((m) => ({ ...m, start: m.start - start, end: m.end - start })),
  };
}

// ------------------------------------------------------------------------------------------------------ alignment
/**
 * Row positions for a column of sentence rows that should sit level with their sentences. `tops` is where each
 * sentence starts and `heights` how tall its row is; a row never moves up (the order is the reading order) and never
 * overlaps the one above, so a crowded stretch pushes the rows below it down by the least that works.
 */
export function layoutRows(
  tops: readonly number[],
  heights: readonly number[],
  gap = 0,
): { tops: number[]; bottom: number } {
  const out: number[] = [];
  let floor = 0;
  tops.forEach((t, i) => {
    const y = Math.max(t, floor);
    out.push(y);
    floor = y + (heights[i] ?? 0) + gap;
  });
  return { tops: out, bottom: floor > 0 ? floor - gap : 0 };
}

/** True when `a` and `b` stand side by side on the page: they share some height and not much width. Boxes are fractions. */
export function standsBeside(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): boolean {
  const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  return overlapY > 0.25 * Math.min(a.h, b.h) && overlapX < 0.15 * Math.min(a.w, b.w);
}
