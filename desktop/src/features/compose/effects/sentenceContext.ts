/**
 * sentenceContext(doc): the citations of a composition, grouped by sentence.
 *
 * Pure and DOM-free, and the ONE implementation of sentences and their citations: Compose's citation labels and the zine
 * studio's Context frames (zines/compositionContext.ts only adds views on top of it) read this same shape, so it is the
 * contract: do not change a field without changing its readers.
 *
 * Input, `SentenceDoc`:
 *   text   the text to read (a page, or a whole variant).
 *   marks  the changed words in it (`MarkLike`: start, end, original, current, index, source?), any order.
 *   base   the engine offset of text[0]; mark offsets are engine offsets (default 0), as in <MarkedText base={...}>.
 *
 * Output, one `SentenceContext` per non-empty sentence, in reading order (sentences with no change have `citations: []`,
 * so `index` is the sentence's position in the text and stays stable; filter on `citations.length` when you only want
 * the changed ones):
 *   index      0-based position of the sentence.
 *   start,end  offsets of the sentence in `text` (relative to text, NOT to base; end exclusive, trailing space trimmed).
 *   text       the sentence as written.
 *   citations  the changes inside it, ordered by position:
 *     number       the citation number the reader sees: mark.index + 1. Numbers are stable per variant (order of the
 *                  first change), so they are NOT necessarily consecutive or ascending inside a sentence.
 *     original     the word that was replaced.
 *     replacement  the word that stands there now.
 *     source       the source passage reference as the Compose cards show it ("Harbour Letters · #3"), when known.
 *     passage      where the replacement came from (chunk, paragraph group, the word's place in the passage), when the
 *                  mark carries it (a mark from the engine does).
 *     start,end    the replaced word's offsets in `text`.
 *
 * A sentence ends at . ! ? or an ellipsis (with any closing quote or bracket) followed by white space or the end of
 * the text, or at a line break. A mark belongs to the sentence that contains its first character.
 */
import type { MarkLike } from './types';

export interface SentenceDoc {
  text: string;
  marks: readonly MarkLike[];
  base?: number;
}

/** Where a replacement word came from: a passage of a paragraph group, and the word's place in it. */
export interface PassageRef {
  chunkId: string;
  groupId: string | null;
  start: number;
  end: number;
}

export interface SentenceCitation {
  number: number;
  original: string;
  replacement: string;
  source?: string;
  passage?: PassageRef;
  start: number;
  end: number;
}

export interface SentenceContext {
  index: number;
  start: number;
  end: number;
  text: string;
  citations: SentenceCitation[];
}

const TERMINATORS = new Set(['.', '!', '?', '…']);
const CLOSERS = new Set(['"', "'", '”', '’', ')', ']', '»']);

/** [start, end) spans of the sentences in `text`, trimmed, without empty ones. */
export function sentenceSpans(text: string): { start: number; end: number }[] {
  const spans: { start: number; end: number }[] = [];
  let from = 0;
  const push = (to: number) => {
    let a = from;
    let b = to;
    while (a < b && /\s/.test(text[a]!)) a++;
    while (b > a && /\s/.test(text[b - 1]!)) b--;
    if (b > a) spans.push({ start: a, end: b });
  };
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === '\n') {
      push(i);
      from = i + 1;
      i++;
    } else if (TERMINATORS.has(c)) {
      let j = i + 1;
      while (j < text.length && (TERMINATORS.has(text[j]!) || CLOSERS.has(text[j]!))) j++;
      if (j >= text.length || /\s/.test(text[j]!)) {
        push(j);
        from = j;
      }
      i = j;
    } else i++;
  }
  push(text.length);
  return spans;
}

/**
 * [start, end) spans of the paragraphs (stanzas) of `text`: blocks separated by one or more blank lines, trimmed. A text
 * with no blank line is one paragraph, however many lines it has.
 */
export function paragraphSpans(text: string): { start: number; end: number }[] {
  const spans: { start: number; end: number }[] = [];
  const re = /\n[ \t]*\n\s*/g;
  let from = 0;
  const push = (to: number) => {
    let a = from;
    let b = to;
    while (a < b && /\s/.test(text[a]!)) a++;
    while (b > a && /\s/.test(text[b - 1]!)) b--;
    if (b > a) spans.push({ start: a, end: b });
  };
  for (let m = re.exec(text); m; m = re.exec(text)) {
    push(m.index);
    from = m.index + m[0].length;
  }
  push(text.length);
  return spans;
}

export function sentenceContext(doc: SentenceDoc): SentenceContext[] {
  const base = doc.base ?? 0;
  const marks = [...doc.marks]
    .filter((m) => m.end > m.start)
    .sort((a, b) => a.start - b.start || a.index - b.index);
  const out: SentenceContext[] = sentenceSpans(doc.text).map((s, index) => ({
    index,
    start: s.start,
    end: s.end,
    text: doc.text.slice(s.start, s.end),
    citations: [],
  }));
  let at = 0;
  for (const m of marks) {
    const start = m.start - base;
    const end = m.end - base;
    if (start < 0 || end > doc.text.length) continue;
    while (at < out.length && out[at]!.end <= start) at++;
    // a mark that falls in the white space between sentences has no sentence to belong to
    const sentence = out[at];
    if (!sentence || start < sentence.start) continue;
    const c: SentenceCitation = {
      number: m.index + 1,
      original: m.original,
      replacement: m.current,
      start,
      end,
    };
    if (m.source) c.source = m.source;
    if (m.chunk_id)
      c.passage = {
        chunkId: m.chunk_id,
        groupId: m.group_id ?? null,
        start: m.chunk_char_start ?? 0,
        end: m.chunk_char_end ?? 0,
      };
    sentence.citations.push(c);
  }
  return out;
}
