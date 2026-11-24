// Which passage words light up, from the hovered word, the variant's marks and the change trail. Port of
// SpComposePassages.refresh_highlights (godot/speculate/compose/sp_compose_passages.gd).
import type { Change, LexiconOut, Mark } from '../deps';
import type { PassageHighlight } from '../effects/parts';
import type { PassageStyle } from '../effects/types';
import { lemmaSpans } from './language';

export interface Hover {
  pos: string;
  /** The word's original form: its own source word is not a candidate. */
  original: string;
  /** The word's lemma, when known: every form of it in the passages lights up (run -> ran). */
  lemma?: string | null;
}

/** What the person asked to see in the passages besides the hover: a pinned lemma and a matching structure. */
export interface PassageExtras {
  /** "Show every form of this lemma in the passages" (the lemma in the word panel was clicked). */
  lemma: { pos: string; lemma: string } | null;
  /** The closest stretch of each passage that matches the selected structure. */
  pattern: readonly { chunk_id: string; start: number; end: number }[];
}

export interface CandidateSpan {
  chunk_id: string;
  start: number;
  end: number;
  form: string;
}

/** Candidate occurrences for a part of speech, excluding one form. */
export function candidateSpans(
  lexicon: LexiconOut['lexicon'] | undefined,
  pos: string,
  excludeForm = '',
): CandidateSpan[] {
  const out: CandidateSpan[] = [];
  const skip = excludeForm.toLowerCase();
  for (const f of lexicon?.[pos] ?? []) {
    if (skip && f.form.toLowerCase() === skip) continue;
    for (const o of f.occurrences)
      out.push({ chunk_id: o.chunk_id, start: o.char_start, end: o.char_end, form: f.form });
  }
  return out;
}

export interface HighlightInput {
  chunkIds: readonly string[];
  hover: Hover | null;
  lexicon: LexiconOut['lexicon'] | undefined;
  marks: readonly Mark[];
  changes: readonly Change[];
  theme: PassageStyle;
  trailLength: number;
  focus: { chunk_id: string; start: number; end: number } | null;
  extras?: PassageExtras | null;
}

export function computeHighlights(input: HighlightInput): Map<string, PassageHighlight[]> {
  const per = new Map<string, PassageHighlight[]>();
  for (const id of input.chunkIds) per.set(id, []);
  if (input.hover) {
    for (const c of candidateSpans(input.lexicon, input.hover.pos, input.hover.original))
      per.get(c.chunk_id)?.push({ start: c.start, end: c.end, kind: 'hover' });
    if (input.hover.lemma)
      for (const c of lemmaSpans(input.lexicon, input.hover.pos, input.hover.lemma))
        per.get(c.chunk_id)?.push({ start: c.start, end: c.end, kind: 'lemma' });
  }
  if (input.extras?.lemma) {
    for (const c of lemmaSpans(input.lexicon, input.extras.lemma.pos, input.extras.lemma.lemma))
      per.get(c.chunk_id)?.push({ start: c.start, end: c.end, kind: 'lemma' });
  }
  for (const p of input.extras?.pattern ?? [])
    per.get(p.chunk_id)?.push({ start: p.start, end: p.end, kind: 'pattern' });
  if (input.theme === 'trail') {
    let age = 0;
    const seen = new Set<string>();
    for (let i = input.changes.length - 1; i >= 0; i--) {
      const c = input.changes[i] as Change;
      if (c.undone || (c.kind !== 'swap' && c.kind !== 'cycle') || c.chunk_id === null) continue;
      const key = `${c.chunk_id}:${c.chunk_char_start}`;
      if (seen.has(key) || !per.has(c.chunk_id)) continue;
      seen.add(key);
      per.get(c.chunk_id)?.push({
        start: c.chunk_char_start ?? 0,
        end: c.chunk_char_end ?? 0,
        kind: 'trail',
        age,
      });
      age += 1;
      if (age > input.trailLength) break;
    }
  } else {
    for (const m of input.marks) {
      if (
        m.chunk_id &&
        m.chunk_char_start !== null &&
        m.chunk_char_end !== null &&
        per.has(m.chunk_id)
      )
        per.get(m.chunk_id)?.push({
          start: m.chunk_char_start,
          end: m.chunk_char_end,
          kind: 'source',
          index: m.index,
        });
    }
  }
  if (input.focus && per.has(input.focus.chunk_id))
    per
      .get(input.focus.chunk_id)
      ?.push({ start: input.focus.start, end: input.focus.end, kind: 'focus' });
  return per;
}
