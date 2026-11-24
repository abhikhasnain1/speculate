import type { FacetField, Facets } from '../../../api/types';
import { lightTokens, nightTokens } from '../../../ui/tokens';
import type { MapData } from '../lib/mapData';
import type { PointColours } from '../lib/colourBy';
import {
  MAX_CATEGORIES,
  DEFAULT_CATEGORY_COLOURS,
  assignCategoryColours,
  foldCategories,
  mix,
  sourceColour,
  type CategoryEntry,
  type MarkerTheme,
} from '../lib/palette';

/** One legend row: a value of the field, its colour, and what carries it. */
export interface SchemeEntry extends CategoryEntry {
  colour: string;
  sources: number;
  sourceIds: string[];
}

/** The colours for one source field: every value has a colour, and every source takes the colour of its first value. */
export interface ColourScheme {
  /** What the colour menu chose (a facet key, or a facet key with {@link EACH_YEAR} for single years). */
  key: string;
  /** The Filters field a click on a legend value filters by; null when the colours have no field of their own. */
  filterKey: string | null;
  label: string;
  multi: boolean;
  entries: SchemeEntry[];
  /** The colour for a source, or the "Not set" colour when it has no value. */
  colourOfSource(id: string): string;
}

/** Neutral greys from the design tokens: Other is the quiet text colour, Not set a lighter step toward the page. */
export function neutralColours(theme: MarkerTheme): { other: string; missing: string } {
  const tk = theme === 'night' ? nightTokens : lightTokens;
  return { other: tk['ink-3'], missing: mix(tk['ink-3'], tk.bg, 0.55) };
}

/** Added to the key of a year field to colour by each single year instead of by decade. */
export const EACH_YEAR = '#each';
/** Single years are offered up to this many (more than that, the decades say it better). */
export const MAX_EACH_YEARS = 24;

interface RawValue {
  value: string;
  label: string;
  role: 'value' | 'other' | 'missing';
  passages: number;
  source_ids: string[];
}

/** The single years a year field's sources carry, oldest first: [] when the field is not a year. */
function eachYearValues(facets: Facets, field: FacetField): RawValue[] {
  if (field.kind !== 'year' || !field.key.startsWith('meta:')) return [];
  const name = field.key.slice('meta:'.length);
  const byYear = new Map<number, string[]>();
  for (const s of facets.sources) {
    const n = Number(s.metadata[name]);
    if (Number.isInteger(n)) byYear.set(n, [...(byYear.get(n) ?? []), s.id]);
  }
  const chunks = new Map(facets.sources.map((s) => [s.id, s.chunk_count]));
  const out: RawValue[] = [...byYear.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([y, ids]) => ({
      value: String(y),
      label: String(y),
      role: 'value' as const,
      passages: ids.reduce((n, id) => n + (chunks.get(id) ?? 0), 0),
      source_ids: ids,
    }));
  const missing = field.values.find((v) => v.role === 'missing');
  if (missing) out.push(missing);
  return out;
}

/** The extra "each year" colour choices of a database: a year field with 2 to {@link MAX_EACH_YEARS} different years. */
export function eachYearFields(facets: Facets | null | undefined): FacetField[] {
  if (!facets) return [];
  return facets.fields.filter((f) => {
    const n = eachYearValues(facets, f).filter((v) => v.role === 'value').length;
    return n >= 2 && n <= MAX_EACH_YEARS;
  });
}

/** Whether a field is worth colouring by: at least two values to tell apart. */
export const colourable = (f: FacetField): boolean =>
  f.values.filter((v) => v.role !== 'missing').length >= 2 || f.values.length >= 2;

export function buildScheme(
  facets: Facets | null | undefined,
  key: string,
  theme: MarkerTheme,
  palette: readonly string[] = DEFAULT_CATEGORY_COLOURS,
): ColourScheme | null {
  const each = key.endsWith(EACH_YEAR);
  const fieldKey = each ? key.slice(0, -EACH_YEAR.length) : key;
  const field = facets?.fields.find((f) => f.key === fieldKey);
  if (!facets || !field) return null;
  const raw: RawValue[] = each ? eachYearValues(facets, field) : field.values;
  if (each && raw.filter((v) => v.role === 'value').length < 2) return null;
  // Years and decades keep their order in time and every one has a place: folding the rare ones into "Other" would hide
  // exactly the eras a reader looks for. Past twelve the colours become a ramp from the earliest to the latest.
  const ordered = each || field.kind === 'year';
  const entriesIn: CategoryEntry[] = raw.map((v) => ({
    value: v.value,
    label: v.label,
    role: v.role,
    count: v.passages,
  }));
  // A palette of eight colours folds after seven values and "Other"; the riso inks, after eleven.
  const room = Math.min(MAX_CATEGORIES, palette.length);
  const folded = ordered ? entriesIn : foldCategories(entriesIn, room);
  const valueCount = folded.filter((e) => e.role === 'value').length;
  const colours = assignCategoryColours(folded, neutralColours(theme), palette);
  if (ordered && valueCount > room) {
    const from = sourceColour(0, palette);
    const to = sourceColour(1, palette);
    let slot = 0;
    for (const e of folded)
      if (e.role === 'value') colours.set(e.value, mix(from, to, slot++ / (valueCount - 1)));
  }
  const ids = (value: string, role: string): string[] => {
    const own = raw.find((v) => v.value === value);
    if (own) return own.source_ids;
    // An "Other" the client made by folding: every value that did not keep a colour.
    const kept = new Set(folded.map((e) => e.value));
    return [
      ...new Set(
        raw.filter((v) => role === 'other' && !kept.has(v.value)).flatMap((v) => v.source_ids),
      ),
    ];
  };
  const entries: SchemeEntry[] = folded.map((e) => {
    const sourceIds = ids(e.value, e.role);
    return { ...e, colour: colours.get(e.value)!, sources: sourceIds.length, sourceIds };
  });
  const bySource = new Map<string, string>();
  for (const e of entries)
    for (const id of e.sourceIds) if (!bySource.has(id)) bySource.set(id, e.colour);
  const missing =
    entries.find((e) => e.role === 'missing')?.colour ?? neutralColours(theme).missing;
  return {
    key,
    filterKey: each ? null : fieldKey,
    label: each ? `${field.label} (each year)` : field.label,
    multi: field.multi,
    entries,
    colourOfSource: (id) => bySource.get(id) ?? missing,
  };
}

/** The scheme as the map views use it: the colour of point `i`, from the source it belongs to. */
export function pointColoursOf(scheme: ColourScheme, map: MapData): PointColours {
  return (i) => scheme.colourOfSource(map.sources[map.sourceIdx[i]!]!);
}

/**
 * Which points to dim: 1 for a point whose source is outside the filter, 0 for the rest. Null when nothing is filtered.
 * (Dimming works per point, so a later phase can dim by region the same way.)
 */
export function dimmedPoints(
  map: MapData,
  matching: ReadonlySet<string> | null,
): Uint8Array | null {
  if (!matching) return null;
  const out = new Uint8Array(map.ids.length);
  const lane = map.sources.map((s) => (matching.has(s) ? 0 : 1));
  for (let i = 0; i < out.length; i++) out[i] = lane[map.sourceIdx[i]!] ?? 0;
  return out;
}
