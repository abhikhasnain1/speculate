import type {
  Chunking,
  Exclusions,
  PassageCause,
  PassageGap,
  PassageItem,
  PassagePreview,
  PassageSection,
  SectionChoice,
} from '../../api/types';

/** Pure rules of the passage preview: what ticking, marking and leaving out do to the draft exclusions. */

export const EMPTY_EXCLUSIONS: Exclusions = { start: null, end: null, sections: [], passages: [] };

type Range = { start: number; end: number };

const overlaps = (a: Range, b: Range) => a.start < b.end && b.start < a.end;
const sameRange = (a: Range, b: Range) => a.start === b.start && a.end === b.end;

/** What a draft needs to remember about a stretch of text: where it is. The engine adds the fingerprint on its way back. */
const anchor = (r: Range): { start: number; end: number } => ({ start: r.start, end: r.end });

function put(list: readonly SectionChoice[], entry: SectionChoice): SectionChoice[] {
  return [...list.filter((e) => !sameRange(e, entry)), entry].sort(
    (a, b) => a.start - b.start || a.end - b.end,
  );
}

/** "The story starts here": everything before this card is left out. */
export function setStart(draft: Exclusions, at: Range): Exclusions {
  return { ...draft, start: anchor(at) };
}

/** "The story ends here": everything after this card is left out. */
export function setEnd(draft: Exclusions, at: Range): Exclusions {
  return { ...draft, end: anchor(at) };
}

export function clearMarker(draft: Exclusions, which: 'start' | 'end'): Exclusions {
  return { ...draft, [which]: null };
}

/** Leave out one passage, by the stretch of text it covers (so it stays left out when the passage size changes). */
export function leaveOutPassage(draft: Exclusions, at: Range): Exclusions {
  return { ...draft, passages: put(draft.passages, { ...anchor(at), include: false }) };
}

export interface SectionTick {
  checked: boolean;
  indeterminate: boolean;
  /** Why the tick cannot be changed here (the section is left out by a marker or by single passages). */
  disabledReason?: string;
}

/** How a section's checkbox looks, from what the engine says about it and what the draft already holds. */
export function sectionTick(draft: Exclusions, s: PassageSection): SectionTick {
  const own = draft.sections.find((e) => sameRange(e, s));
  if (s.state === 'in') return { checked: true, indeterminate: false };
  if (s.state === 'partly') return { checked: false, indeterminate: true };
  if (s.suggested || own) return { checked: false, indeterminate: false };
  return {
    checked: false,
    indeterminate: false,
    disabledReason: 'Left out by the start or end marker, or by passages you left out one by one.',
  };
}

/** Tick or untick a section. Ticking back a suggestion is remembered as such; unticking a normal section leaves it out. */
export function toggleSection(draft: Exclusions, s: PassageSection): Exclusions {
  const own = draft.sections.find((e) => sameRange(e, s));
  const on = s.state === 'in' || s.state === 'partly';
  if (on) {
    if (own && own.include) return { ...draft, sections: draft.sections.filter((e) => e !== own) };
    return { ...draft, sections: put(draft.sections, { ...anchor(s), include: false }) };
  }
  if (own && !own.include) return { ...draft, sections: draft.sections.filter((e) => e !== own) };
  if (s.suggested)
    return { ...draft, sections: put(draft.sections, { ...anchor(s), include: true }) };
  return draft;
}

/** The reason a left-out stretch is shown as "Include again": the causes that decide it. */
export function primaryCauses(gap: PassageGap): PassageCause[] {
  const whole = gap.causes.filter((c) => c.start <= gap.start && c.end >= gap.end);
  const rank = { start: 0, end: 0, section: 1, passage: 2, suggestion: 3 } as const;
  return [...(whole.length > 0 ? whole : gap.causes)].sort(
    (a, b) => rank[a.kind] - rank[b.kind] || a.start - b.start,
  );
}

/** Put back what one cause left out. A marker is cleared; a choice of yours is undone; a suggestion is ticked back on. */
export function includeCause(draft: Exclusions, cause: PassageCause): Exclusions {
  switch (cause.kind) {
    case 'start':
      return clearMarker(draft, 'start');
    case 'end':
      return clearMarker(draft, 'end');
    case 'section':
      return { ...draft, sections: draft.sections.filter((e) => e.include || !overlaps(e, cause)) };
    case 'passage':
      return { ...draft, passages: draft.passages.filter((e) => e.include || !overlaps(e, cause)) };
    case 'suggestion':
      return cause.scope === 'section'
        ? { ...draft, sections: put(draft.sections, { ...anchor(cause), include: true }) }
        : { ...draft, passages: put(draft.passages, { ...anchor(cause), include: true }) };
  }
}

/** Plain words for a cause. */
export function causeText(c: PassageCause): string {
  switch (c.kind) {
    case 'start':
      return 'Before the story starts.';
    case 'end':
      return 'After the story ends.';
    case 'section':
      return c.label ? `You left out the section “${c.label}”.` : 'You left this section out.';
    case 'passage':
      return 'You left this passage out.';
    case 'suggestion':
      return c.reason;
  }
}

/** The label of the button that puts a cause back. */
export function includeLabel(c: PassageCause): string {
  return c.kind === 'start' || c.kind === 'end' ? 'Remove marker' : 'Include again';
}

const canonicalList = (l: readonly SectionChoice[]) =>
  l.map((e) => [e.start, e.end, e.include] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]);

/** Whether two sets of exclusions leave out the same text (fingerprints and probes do not matter). */
export function sameExclusions(a: Exclusions, b: Exclusions): boolean {
  const edge = (x: Exclusions['start']) => (x ? `${x.start}-${x.end}` : '');
  return (
    edge(a.start) === edge(b.start) &&
    edge(a.end) === edge(b.end) &&
    JSON.stringify(canonicalList(a.sections)) === JSON.stringify(canonicalList(b.sections)) &&
    JSON.stringify(canonicalList(a.passages)) === JSON.stringify(canonicalList(b.passages))
  );
}

export const isEmptyExclusions = (e: Exclusions): boolean => sameExclusions(e, EMPTY_EXCLUSIONS);

/** The passage sizes the panel offers: a paragraph, or windows of 2, 3 or 5 sentences. Any other size already in use is added. */
export function sizeChoices(
  current: Chunking,
): { value: string; label: string; chunking: Chunking }[] {
  const out: { value: string; label: string; chunking: Chunking }[] = [
    { value: 'p', label: 'Paragraph', chunking: { mode: 'paragraph' } },
    ...[2, 3, 5].map((n) => ({
      value: `s${n}`,
      label: `${n} sentences`,
      chunking: { mode: 'sentences', size: n } as Chunking,
    })),
  ];
  if (current.mode === 'sentences' && ![2, 3, 5].includes(current.size))
    out.push({
      value: `s${current.size}`,
      label: current.size === 1 ? '1 sentence' : `${current.size} sentences`,
      chunking: current,
    });
  return out;
}
export const sizeValue = (c: Chunking): string => (c.mode === 'paragraph' ? 'p' : `s${c.size}`);

const num = (n: number) => n.toLocaleString('en-US');

/** "412 passages · 38,210 words · 3 left out · 5 look odd" */
export function describeCounts(
  p: Pick<PassagePreview, 'passage_count' | 'passage_words' | 'items' | 'flagged'>,
): string {
  const gaps = p.items.filter((i) => i.kind === 'gap').length;
  const parts = [
    `${num(p.passage_count)} ${p.passage_count === 1 ? 'passage' : 'passages'}`,
    `${num(p.passage_words)} ${p.passage_words === 1 ? 'word' : 'words'}`,
  ];
  if (gaps > 0) parts.push(`${num(gaps)} left out`);
  if (p.flagged > 0) parts.push(`${num(p.flagged)} look odd or short`);
  return parts.join(' · ');
}

/** Index of the first item that starts at or after `offset` (where an outline entry scrolls to). */
export function itemAtOrAfter(items: readonly PassageItem[], offset: number): number {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (items[mid]!.end <= offset) lo = mid + 1;
    else hi = mid;
  }
  return Math.min(lo, Math.max(0, items.length - 1));
}

/** Where the arrow keys go: the next or previous item, stopping at the ends. */
export function stepIndex(current: number, delta: number, count: number): number {
  if (count === 0) return -1;
  return Math.min(count - 1, Math.max(0, current + delta));
}

/** Words per passage, for the small bar on a card: relative to the longest card shown. */
export function wordShare(words: number, longest: number): number {
  return longest <= 0 ? 0 : Math.max(0.04, Math.min(1, words / longest));
}
