/**
 * What colours the maps. `rank` (the results' order) and `source` (one ink per source) were the first two; a source
 * field from the Filters panel (`field:meta:year`, `field:authors`) is the third, and `region` (the 2D layout's
 * regions) the fourth, and `label` (a saved label's score, 3B) the fifth. The extension point is {@link PointColours}, which the views draw from without knowing what
 * the colours stand for.
 */
export type ColourBy = 'rank' | 'source' | 'region' | 'label' | `field:${string}`;

export const FIELD_PREFIX = 'field:';

export const fieldColour = (key: string): ColourBy => `${FIELD_PREFIX}${key}`;

/** The facet field a colour choice names, or null for rank, source and region. */
export function fieldOfColour(c: ColourBy): string | null {
  return c.startsWith(FIELD_PREFIX) ? c.slice(FIELD_PREFIX.length) : null;
}

/** Whatever was stored, as a colour choice: anything unrecognised falls back to `fallback`. */
export function sanitiseColourBy(v: unknown, fallback: ColourBy = 'rank'): ColourBy {
  if (v === 'rank' || v === 'source' || v === 'region' || v === 'label') return v;
  if (typeof v === 'string' && v.startsWith(FIELD_PREFIX) && v.length > FIELD_PREFIX.length)
    return v as ColourBy;
  return fallback;
}

/**
 * How a map view paints categories: the colour of point `i` (an index into the map's points), or null to use its own
 * default. Sources, fields and regions all come through this one shape.
 */
export type PointColours = (i: number) => string | null;

/** Points the filters leave out keep this share of their usual opacity (every map view). */
export const DIM_ALPHA = 0.22;

/**
 * Labels of the Colour by menu. A source detail may be called "source", "rank" or "map region" like one of the built-in
 * choices: it then reads "(detail)" so the two are never the same words (a second "Colour: source" in the menu).
 */
export function detailColourLabel(label: string, taken: readonly string[]): string {
  const norm = (x: string) => x.trim().toLowerCase();
  const clash = (x: string) => taken.some((t) => norm(t) === norm(x));
  const base = `Colour: ${label}`;
  if (!clash(base)) return base;
  const plain = `${base} (detail)`;
  if (!clash(plain)) return plain;
  let n = 2;
  while (clash(`${base} (detail ${n})`)) n += 1;
  return `${base} (detail ${n})`;
}
