import type {
  KeywordsIn,
  MapGrouping,
  MustContain,
  QuerySpec,
  RegionItem,
} from '../../../api/types';

/**
 * Distinctive words (Observe phase D1): which selection the passages panel asks about, and how picked words become a
 * Must contain filter. Pure, so the rules can be tested without a browser.
 *
 * A selection is active when a region is chosen, the filters are on, or a saved group is open. Picking words filters
 * the same selection with "must contain": the picked words are a *refinement*, so the list of words is still asked
 * about the selection without them (otherwise the list would shrink under the pointer after every click).
 */

/** The Must contain filter a set of picked words stands for: every word, any order. Null when none are picked. */
export function mustFromPicks(words: readonly string[]): MustContain | null {
  return words.length > 0 ? { text: words.join(' '), mode: 'word' } : null;
}

/** The words that are picked, as far as the applied Must contain still says so: anything else typed replaces them. */
export function activePicks(picked: readonly string[], must: MustContain | null): string[] {
  const want = mustFromPicks(picked);
  return want && must && must.mode === want.mode && must.text === want.text ? [...picked] : [];
}

/** `word` added to the picks, or removed when it is already there. */
export function togglePick(picked: readonly string[], word: string): string[] {
  return picked.includes(word) ? picked.filter((w) => w !== word) : [...picked, word];
}

export interface SelectionInput {
  /** The group that is open, if any (a saved group is read-only: its passages are the selection). */
  groupId?: string;
  /** The query on screen: a region query selects that region's passages. */
  spec: QuerySpec | null;
  /** The region that query names, when it is known (see `selectedRegion`). */
  region: Pick<RegionItem, 'id' | 'level'> | null;
  only: readonly string[] | undefined;
  /** The Must contain filter the user chose, without the words picked from the list. */
  must: MustContain | null;
  /** The arrangement the region's id belongs to (absent: the default). */
  grouping?: MapGrouping;
}

/** What to ask /keywords about, or null when nothing is selected (no region, no filter, no group). */
export function keywordSelection(i: SelectionInput): KeywordsIn | null {
  if (i.groupId) return { group_id: i.groupId };
  const out: KeywordsIn = {};
  if (i.region && i.spec?.kind === 'region')
    out.region = {
      level: i.region.level,
      region: i.region.id,
      ...(i.grouping === 'theme' ? { grouping: 'theme' as const } : {}),
    };
  if (i.only) out.only_sources = [...i.only];
  if (i.must) out.must_contain = i.must;
  return Object.keys(out).length > 0 ? out : null;
}

/** The selection in words: "the region harbour · lantern", "the filtered passages", "this saved group". */
export function selectionLabel(i: SelectionInput, regionName: string): string {
  if (i.groupId) return 'this saved group';
  if (i.region && i.spec?.kind === 'region') return `the region ${regionName}`;
  return 'the filtered passages';
}
