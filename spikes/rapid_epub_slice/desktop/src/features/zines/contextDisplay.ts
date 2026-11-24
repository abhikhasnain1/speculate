// How a Context frame shows what was replaced: the grouping (word, sentence or paragraph), which parts of each row are
// drawn (number, original, arrow, replacement, source, label) and what each part looks like. Pure and DOM-free; the
// frame fields these read are validated by the engine (`zines/model2.py`, comp_context).
import type { CompContextFrame, PartStyle } from './model';
import { contextEntries, paragraphSpans, sentenceContext } from './compositionContext';
import type { ContextDoc, ContextEntry } from './compositionContext';

export type ContextGrouping = 'word' | 'sentence' | 'paragraph';
export const CONTEXT_GROUPINGS: readonly { id: ContextGrouping; label: string; hint: string }[] = [
  { id: 'word', label: 'Word', hint: 'One replaced word on each line.' },
  { id: 'sentence', label: 'Sentence', hint: 'The words of each sentence on one line.' },
  { id: 'paragraph', label: 'Paragraph', hint: 'The words of each stanza or paragraph together.' },
];

export type ContextPart = 'number' | 'original' | 'arrow' | 'replacement' | 'source' | 'label';
export const CONTEXT_PARTS: readonly { id: ContextPart; label: string }[] = [
  { id: 'number', label: 'Number' },
  { id: 'original', label: 'Replaced word' },
  { id: 'arrow', label: 'Arrow' },
  { id: 'replacement', label: 'New word' },
  { id: 'source', label: 'Source' },
  { id: 'label', label: 'Group label' },
];

export type { PartStyle } from './model';
export type PartStyles = Partial<Record<ContextPart, PartStyle>>;

/** What a new Context frame (and one saved before these options existed) shows. */
export const CONTEXT_PART_DEFAULTS = {
  grouping: 'sentence' as ContextGrouping,
  show_number: 'auto' as boolean | 'auto',
  show_original: true,
  strike_original: false,
  show_arrow: false,
  show_replacement: false,
  show_source: false,
  show_label: false,
  show_meta: true,
  part_styles: {} as PartStyles,
};

/** True when the composition's mark style prints citation numbers beside its words. */
export function numbersShown(markStyle: string | undefined): boolean {
  return markStyle === 'cite_sup' || markStyle === 'cite_sub';
}

export interface PartFlags {
  number: boolean;
  original: boolean;
  strike: boolean;
  arrow: boolean;
  replacement: boolean;
  source: boolean;
  label: boolean;
}
/** The parts to draw. `citing`: the composition shows citation numbers (the numbers are then on unless switched off). */
export function partFlags(
  f: Pick<
    CompContextFrame,
    | 'show_number'
    | 'show_original'
    | 'strike_original'
    | 'show_arrow'
    | 'show_replacement'
    | 'show_source'
    | 'show_label'
  >,
  citing: boolean,
): PartFlags {
  return {
    number: f.show_number === 'auto' ? citing : f.show_number,
    original: f.show_original,
    strike: f.strike_original,
    arrow: f.show_arrow,
    replacement: f.show_replacement,
    source: f.show_source,
    label: f.show_label,
  };
}

/** One line (or block) of a Context: where it starts in the composition's text, what it is called, and its words. */
export interface ContextUnit {
  key: string;
  /** Offset of the unit's first character in the composition text: the row sits level with it. */
  start: number;
  label: string;
  entries: ContextEntry[];
}

export function contextUnits(doc: ContextDoc, grouping: ContextGrouping): ContextUnit[] {
  if (grouping === 'word')
    return contextEntries(doc).map((e) => ({
      key: `w${e.number}-${e.start}`,
      start: e.start,
      label: '',
      entries: [e],
    }));
  if (grouping === 'sentence')
    return sentenceContext(doc)
      .filter((s) => s.citations.length)
      .map((s) => ({
        key: `s${s.index}`,
        start: s.start,
        label: `Sentence ${s.index + 1}`,
        entries: s.citations,
      }));
  const entries = contextEntries(doc);
  return paragraphSpans(doc.text)
    .map((p, i) => ({
      key: `p${i}`,
      start: p.start,
      label: `Stanza ${i + 1}`,
      entries: entries.filter((e) => e.start >= p.start && e.start < p.end),
    }))
    .filter((u) => u.entries.length);
}

export { paragraphSpans };
