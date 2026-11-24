// Pure logic for the language tools in the word panel: the lemma behind a word (for the hover that lights every form of
// it), the chips for "Other forms", and what a drag selection asks the engine about.
import type { LanguageOut, LexiconOut, StructureMatch, Token, WordForm } from '../deps';
import type { CandidateSpan } from './highlights';

/** The lemma of a word on the sheet: the engine's own (carried on the token), else the passages' lexicon's for that form. */
export function lemmaForWord(
  text: string,
  pos: string,
  tokenLemma: string | undefined,
  lexicon: LexiconOut['lexicon'] | undefined,
): string | null {
  if (tokenLemma) return tokenLemma;
  const low = text.toLowerCase();
  const hit = lexicon?.[pos]?.find((f) => f.form.toLowerCase() === low);
  if (hit?.lemma) return hit.lemma.toLowerCase();
  return null;
}

/** Every occurrence in the passages of a form of `lemma` in this part of speech: run, runs, ran. */
export function lemmaSpans(
  lexicon: LexiconOut['lexicon'] | undefined,
  pos: string,
  lemma: string,
): CandidateSpan[] {
  const out: CandidateSpan[] = [];
  const want = lemma.toLowerCase();
  for (const f of lexicon?.[pos] ?? []) {
    if (f.lemma.toLowerCase() !== want) continue;
    for (const o of f.occurrences)
      out.push({ chunk_id: o.chunk_id, start: o.char_start, end: o.char_end, form: f.form });
  }
  return out;
}

export interface FormChip {
  form: string;
  label: string;
  current: boolean;
  /** The passages hold this very spelling; null when no group is chosen (nothing to compare with). */
  inSources: boolean | null;
  /** The spelling was made by suffix rules for a word the dictionary does not know: it can be wrong. */
  byRules: boolean;
  /** What a screen reader and the tooltip say. */
  description: string;
}

/** The "Other forms" chips, each marked with what is known about it. */
export function formChips(forms: readonly WordForm[]): FormChip[] {
  return forms.map((f) => {
    const notes: string[] = [f.label];
    if (f.in_sources === false) notes.push('not in your sources');
    else if (f.in_sources === true)
      notes.push(f.passages === 1 ? 'in 1 passage' : `in ${f.passages} passages`);
    if (f.made_by === 'rules') notes.push('made by rules, may be wrong');
    if (f.current) notes.push('the current word');
    else if (f.original) notes.push('the original word');
    return {
      form: f.form,
      label: f.label,
      current: f.current,
      inSources: f.in_sources,
      byRules: f.made_by === 'rules',
      description: notes.join(', '),
    };
  });
}

/** How the "word as written" differs from what a click gives, said in one line under the language line. */
export function madeNote(
  language: Pick<LanguageOut, 'generated' | 'original' | 'lemma'>,
): string | null {
  if (!language.generated) return null;
  return language.lemma
    ? `A form of “${language.lemma}” made for this slot. Not in your sources.`
    : 'Made for this slot. Not in your sources.';
}

/** Where the passage highlights from a structure match go: chunk -> spans. */
export function patternSpans(
  matches: readonly StructureMatch[] | undefined,
): { chunk_id: string; start: number; end: number }[] {
  return (matches ?? []).map((m) => ({
    chunk_id: m.chunk_id,
    start: m.char_start,
    end: m.char_end,
  }));
}

/** The words of the selection that a structure question covers: the selection's own range, grown to whole words. */
export function selectionWordRange(
  tokens: readonly Token[],
  start: number,
  end: number,
): { start: number; end: number; words: number } | null {
  let first = -1;
  let last = -1;
  let words = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] as Token;
    if (t.char_end <= start) continue;
    if (t.char_start >= end) break;
    if (!t.is_word) continue;
    if (first === -1) first = i;
    last = i;
    words++;
  }
  if (first === -1) return null;
  return {
    start: (tokens[first] as Token).char_start,
    end: (tokens[last] as Token).char_end,
    words,
  };
}

/** A part-of-speech pattern in plain words: "determiner · adjective · noun · verb". */
export function patternLabel(
  pattern: readonly { pos: string }[],
  names: Record<string, string>,
): string {
  return pattern.map((p) => names[p.pos] ?? 'word').join(' · ');
}
