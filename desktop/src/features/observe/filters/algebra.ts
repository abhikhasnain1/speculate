import type { FacetField, FacetValue, Facets, MustContain } from '../../../api/types';

/**
 * The Filters panel's state and the rules for combining it. A filter is a list of chosen values for some fields.
 * Values within one field combine with OR (1970s or 1980s); fields combine with AND (1970s and women). Every facet
 * is source-level, so any combination resolves to a set of source ids, which is what the query sends as `only_sources`.
 * Pure functions, no UI.
 */

/** Field key (`authors`, `tags`, `meta:year`) to the chosen value keys. A field with no values is not in the object. */
export type FilterState = Readonly<Record<string, readonly string[]>>;

export const NO_FILTERS: FilterState = Object.freeze({});

export const isActive = (f: FilterState): boolean => Object.keys(f).length > 0;

/** How many chosen values there are, over all fields. */
export const valueCount = (f: FilterState): number =>
  Object.values(f).reduce((n, v) => n + v.length, 0);

/** The state with empty fields and repeated values removed and the keys in order, so equal filters are equal. */
export function cleanFilters(f: FilterState | null | undefined): FilterState {
  const out: Record<string, string[]> = {};
  if (!f || typeof f !== 'object') return NO_FILTERS;
  for (const key of Object.keys(f).sort()) {
    const raw = f[key];
    if (!Array.isArray(raw)) continue;
    const vals = [...new Set(raw.filter((v): v is string => typeof v === 'string'))];
    if (vals.length > 0) out[key] = vals;
  }
  return Object.keys(out).length > 0 ? out : NO_FILTERS;
}

/** Adds the value to its field, or takes it away when it is already chosen. */
export function toggleValue(f: FilterState, key: string, value: string): FilterState {
  const cur = f[key] ?? [];
  const next = cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value];
  return cleanFilters({ ...f, [key]: next });
}

export function clearField(f: FilterState, key: string): FilterState {
  return cleanFilters(Object.fromEntries(Object.entries(f).filter(([k]) => k !== key)));
}

/**
 * The part of `f` that `facets` can still answer: fields that no longer exist and values that are no longer offered
 * (a source was edited or trashed since the filter was made) are dropped, so a stale filter cannot hide everything.
 */
export function effectiveFilters(facets: Facets | null | undefined, f: FilterState): FilterState {
  if (!facets) return f;
  const out: Record<string, string[]> = {};
  for (const [key, vals] of Object.entries(f)) {
    const field = facets.fields.find((x) => x.key === key);
    if (!field) continue;
    const have = new Set(field.values.map((v) => v.value));
    const kept = vals.filter((v) => have.has(v));
    if (kept.length > 0) out[key] = kept;
  }
  return cleanFilters(out);
}

/** The sources that carry any of `values` (OR within a field). */
export function sourcesOfValues(field: FacetField, values: readonly string[]): Set<string> {
  const out = new Set<string>();
  const want = new Set(values);
  for (const v of field.values) if (want.has(v.value)) for (const id of v.source_ids) out.add(id);
  return out;
}

/**
 * The sources that pass every field of the filter (AND across fields), or null when there is no filter. `except` leaves
 * one field out: that is how a chart shows what choosing another of its values would match.
 */
export function matchingSources(
  facets: Facets,
  f: FilterState,
  except?: string,
): Set<string> | null {
  const keys = Object.keys(f).filter((k) => k !== except);
  if (keys.length === 0) return null;
  let out = null as Set<string> | null;
  for (const key of keys) {
    const field = facets.fields.find((x) => x.key === key);
    if (!field) continue;
    const here = sourcesOfValues(field, f[key]!);
    out = out === null ? here : new Set([...out].filter((id) => here.has(id)));
  }
  return out;
}

/** The ids to send as `only_sources`: sorted, so equal filters make equal queries. Undefined when nothing is filtered. */
export function onlySources(
  facets: Facets | null | undefined,
  f: FilterState,
): string[] | undefined {
  if (!facets || !isActive(f)) return undefined;
  const set = matchingSources(facets, f);
  return set ? [...set].sort() : undefined;
}

export interface Bar {
  value: string;
  label: string;
  role: FacetValue['role'];
  /** Passages carrying the value, whatever the filters say. */
  total: number;
  /** Of those, the passages in sources that pass the other fields' filters. */
  match: number;
  sources: number;
  matchSources: number;
  /** The value is chosen in the filter. */
  selected: boolean;
  /** Passages of the current selection that carry the value; undefined when nothing is selected. */
  shared?: number;
}

/**
 * One chart's bars. `match` counts under the filters of the *other* fields, so a chart always shows what choosing one
 * of its values would give; the field's own choice is shown as `selected`. `selection` is what is selected on the map
 * (one source id per selected passage): each bar then also says how many of those passages carry the value.
 */
export function barsFor(
  facets: Facets,
  f: FilterState,
  field: FacetField,
  chunkCounts: ReadonlyMap<string, number>,
  selection?: readonly string[],
): Bar[] {
  const others = matchingSources(facets, f, field.key);
  const chosen = new Set(f[field.key] ?? []);
  return field.values.map((v) => {
    const ids = others ? v.source_ids.filter((id) => others.has(id)) : v.source_ids;
    const bar: Bar = {
      value: v.value,
      label: v.label,
      role: v.role,
      total: v.passages,
      match: ids.reduce((n, id) => n + (chunkCounts.get(id) ?? 0), 0),
      sources: v.sources,
      matchSources: ids.length,
      selected: chosen.has(v.value),
    };
    if (selection) {
      const have = new Set(v.source_ids);
      bar.shared = selection.reduce((n, id) => n + (have.has(id) ? 1 : 0), 0);
    }
    return bar;
  });
}

/** Passages per source, from the facets (live sources of the database). */
export function chunkCountsOf(facets: Facets): Map<string, number> {
  return new Map(facets.sources.map((s) => [s.id, s.chunk_count]));
}

/** How many passages are in `sources` (all of them when null). */
export function passagesIn(facets: Facets, sources: ReadonlySet<string> | null): number {
  return facets.sources.reduce(
    (n, s) => n + (!sources || sources.has(s.id) ? s.chunk_count : 0),
    0,
  );
}

// ---------------------------------------------------------------------------------------------- chips

export interface Chip {
  /** `field:<key>` or `must`. */
  id: string;
  /** The key of the field the chip clears, or `must`. */
  field: string;
  text: string;
  /** The same in full, for the tooltip and the screen reader. */
  full: string;
}

const shortList = (labels: readonly string[]): string =>
  labels.length <= 2 ? labels.join(', ') : `${labels[0]}, ${labels[1]} +${labels.length - 2}`;

/** "Year: 1970s, 1980s +1": one chip per field with a choice. */
export function chipsOf(facets: Facets | null | undefined, f: FilterState): Chip[] {
  const out: Chip[] = [];
  for (const [key, vals] of Object.entries(f)) {
    const field = facets?.fields.find((x) => x.key === key);
    if (facets && !field) continue;
    const labels = vals.map((v) => field?.values.find((x) => x.value === v)?.label ?? v);
    const name = field?.label ?? key.replace(/^meta:/, '');
    out.push({
      id: `field:${key}`,
      field: key,
      text: `${name}: ${shortList(labels)}`,
      full: `${name}: ${labels.join(', ')}`,
    });
  }
  return out;
}

/** `Contains "sea"` (a phrase: `Contains the phrase "sea of"`). */
export function mustChip(must: MustContain | null | undefined): Chip | null {
  if (!must) return null;
  const text =
    must.mode === 'phrase'
      ? `Phrase \u201c${must.text}\u201d`
      : `Contains \u201c${must.text}\u201d`;
  return { id: 'must', field: 'must', text, full: text };
}

/** All chips in the bar: the fields, then Must contain. */
export function allChips(
  facets: Facets | null | undefined,
  f: FilterState,
  must: MustContain | null | undefined,
): Chip[] {
  const m = mustChip(must);
  return [...chipsOf(facets, f), ...(m ? [m] : [])];
}

/** One line for a screen reader or a tooltip: "1970s · Women · +2". */
export function summaryText(facets: Facets | null | undefined, f: FilterState, max = 2): string {
  const labels: string[] = [];
  for (const [key, vals] of Object.entries(f)) {
    const field = facets?.fields.find((x) => x.key === key);
    for (const v of vals) labels.push(field?.values.find((x) => x.value === v)?.label ?? v);
  }
  return labels.length <= max
    ? labels.join(' \u00b7 ')
    : `${labels.slice(0, max).join(' \u00b7 ')} \u00b7 +${labels.length - max}`;
}

/** Equal filters (and equal Must contain) make the same query. */
export function sameFilters(
  a: { filters: FilterState; must: MustContain | null },
  b: { filters: FilterState; must: MustContain | null },
): boolean {
  return (
    JSON.stringify(cleanFilters(a.filters)) === JSON.stringify(cleanFilters(b.filters)) &&
    JSON.stringify(a.must ?? null) === JSON.stringify(b.must ?? null)
  );
}

/** What a result card should mark for Must contain: the words (word mode) or the whole phrase, lowercase. */
export function requiredWords(must: MustContain | null | undefined): string[] {
  if (!must) return [];
  const text = must.text
    .toLowerCase()
    .replace(/[\u2019\u2018\u02bc]/g, "'")
    .split(/\s+/)
    .filter(Boolean);
  return must.mode === 'phrase' ? [text.join(' ')] : [...new Set(text)];
}

/** "3 sources and containing \u201csea\u201d": what narrows a query, for an empty state. Empty when nothing does. */
export function restrictionNote(
  onlyCount: number | undefined,
  must: MustContain | null | undefined,
): string {
  const parts: string[] = [];
  if (onlyCount !== undefined)
    parts.push(`the ${onlyCount === 1 ? '1 source' : `${onlyCount} sources`} left by the filters`);
  if (must)
    parts.push(`${must.mode === 'phrase' ? 'the phrase' : 'the word'} \u201c${must.text}\u201d`);
  return parts.join(' and ');
}
