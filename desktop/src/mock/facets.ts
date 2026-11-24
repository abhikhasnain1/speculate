// The mock's version of GET /v2/databases/{id}/facets: the same rules as engine/wisp_slice/v2/facets.py, so the screens
// behave the same against the mock and the real engine. Reads the live source records.

export interface FacetSourceIn {
  id: string;
  title: string;
  authors: string[];
  tags: string[];
  metadata: Record<string, unknown>;
  chunk_count: number;
}

interface FacetValueOut {
  value: string;
  label: string;
  role: 'value' | 'other' | 'missing';
  sources: number;
  passages: number;
  source_ids: string[];
}

const MAX_VALUES = 12;
const OTHER = '__other__';
const MISSING = '__missing__';
const NUMERIC_BINS = 8;
const DISCRETE_LIMIT = 10;

const fmt = (n: number) => String(Number(n.toPrecision(6)));

function parseNumber(text: string): number | null {
  const t = text.trim().replace(/,/g, '');
  if (t === '') return null;
  const n = Number(t);
  if (Number.isFinite(n)) return n;
  // A decade written as a word ("1950s") is the year it starts: time, not a category.
  const d = /^(\d{3}0)'?s$/.exec(t);
  return d ? Number(d[1]) : null;
}

function niceStep(raw: number): number {
  if (raw <= 0) return 1;
  const mag = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 2.5, 5, 10]) if (raw <= m * mag) return m * mag;
  return 10 * mag;
}

type Chunks = Record<string, number>;

function entry(
  value: string,
  label: string,
  ids: string[],
  chunks: Chunks,
  role: FacetValueOut['role'] = 'value',
): FacetValueOut {
  return {
    value,
    label,
    role,
    sources: ids.length,
    passages: ids.reduce((n, id) => n + (chunks[id] ?? 0), 0),
    source_ids: ids,
  };
}

function categorical(
  per: Record<string, string[]>,
  order: string[],
  chunks: Chunks,
): { values: FacetValueOut[]; multi: boolean } {
  const groups = new Map<string, { ids: string[]; spellings: Map<string, number> }>();
  let multi = false;
  for (const sid of order) {
    const seen = new Set<string>();
    const vals = per[sid] ?? [];
    multi = multi || vals.length > 1;
    for (const raw of vals) {
      const text = raw.split(/\s+/).filter(Boolean).join(' ');
      const key = text.toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const g = groups.get(key) ?? { ids: [] as string[], spellings: new Map<string, number>() };
      g.ids.push(sid);
      g.spellings.set(text, (g.spellings.get(text) ?? 0) + 1);
      groups.set(key, g);
    }
  }
  const label = (g: { spellings: Map<string, number> }) =>
    [...g.spellings.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]![0];
  const total = (ids: string[]) => ids.reduce((n, id) => n + (chunks[id] ?? 0), 0);
  const ranked = [...groups.values()].sort(
    (a, b) =>
      b.ids.length - a.ids.length ||
      total(b.ids) - total(a.ids) ||
      label(a).toLowerCase().localeCompare(label(b).toLowerCase()),
  );
  const keep = ranked.length <= MAX_VALUES ? ranked : ranked.slice(0, MAX_VALUES - 1);
  const values = keep.map((g) => entry(label(g), label(g), g.ids, chunks));
  if (ranked.length > keep.length) {
    const folded = new Set(ranked.slice(keep.length).flatMap((g) => g.ids));
    values.push(
      entry(
        OTHER,
        'Other',
        order.filter((s) => folded.has(s)),
        chunks,
        'other',
      ),
    );
  }
  return { values, multi };
}

function decades(nums: Map<string, number>, order: string[], chunks: Chunks): FacetValueOut[] {
  const bins = new Map<number, string[]>();
  for (const sid of order) {
    const n = nums.get(sid);
    if (n === undefined) continue;
    const d = Math.floor(n / 10) * 10;
    bins.set(d, [...(bins.get(d) ?? []), sid]);
  }
  return [...bins.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([d, ids]) => entry(String(d), `${d}s`, ids, chunks));
}

function numericBins(nums: Map<string, number>, order: string[], chunks: Chunks): FacetValueOut[] {
  const distinct = [...new Set(nums.values())].sort((a, b) => a - b);
  if (distinct.length <= DISCRETE_LIMIT)
    return distinct.map((v) =>
      entry(
        fmt(v),
        fmt(v),
        order.filter((s) => nums.get(s) === v),
        chunks,
      ),
    );
  const lo = distinct[0]!;
  const hi = distinct[distinct.length - 1]!;
  const step = niceStep((hi - lo) / NUMERIC_BINS);
  const start = Math.floor(lo / step) * step;
  const count = Math.max(1, Math.floor((hi - start) / step) + 1);
  const bins: string[][] = Array.from({ length: count }, () => []);
  for (const sid of order) {
    const n = nums.get(sid);
    if (n !== undefined) bins[Math.min(Math.floor((n - start) / step), count - 1)]!.push(sid);
  }
  return bins.map((ids, i) => {
    const a = start + i * step;
    return entry(fmt(a), `${fmt(a)}\u2013${fmt(a + step)}`, ids, chunks);
  });
}

function field(
  key: string,
  label: string,
  per: Record<string, string[]>,
  order: string[],
  chunks: Chunks,
  multiKind = false,
) {
  const present = order.filter((s) => (per[s] ?? []).some((v) => v.trim() !== ''));
  if (present.length === 0) return null;
  const missing = order.filter((s) => !present.includes(s));
  let kind: 'categorical' | 'numeric' | 'year' = 'categorical';
  let multi = multiKind;
  let values: FacetValueOut[];
  const nums = new Map<string, number>();
  if (!multiKind) {
    for (const s of present) {
      const n = parseNumber(per[s]![0]!);
      if (n === null) {
        nums.clear();
        break;
      }
      nums.set(s, n);
    }
  }
  if (nums.size > 0 && nums.size === present.length) {
    const year = [...nums.values()].every((v) => Number.isInteger(v) && v >= 1000 && v <= 2100);
    kind = year ? 'year' : 'numeric';
    values = year ? decades(nums, order, chunks) : numericBins(nums, order, chunks);
  } else {
    const cleaned: Record<string, string[]> = {};
    for (const s of present) cleaned[s] = (per[s] ?? []).filter((v) => v.trim() !== '');
    const c = categorical(cleaned, order, chunks);
    values = c.values;
    multi = multi || c.multi;
  }
  if (missing.length > 0) values.push(entry(MISSING, 'Not set', missing, chunks, 'missing'));
  return { key, label, kind, multi, set_count: present.length, values };
}

export function buildFacets(dbId: string, sources: readonly FacetSourceIn[]) {
  const order = sources.map((s) => s.id);
  const chunks: Chunks = Object.fromEntries(sources.map((s) => [s.id, s.chunk_count]));
  const authors: Record<string, string[]> = {};
  const tags: Record<string, string[]> = {};
  const meta = new Map<string, Record<string, string[]>>();
  for (const s of sources) {
    authors[s.id] = s.authors;
    tags[s.id] = s.tags;
    for (const [k, v] of Object.entries(s.metadata)) {
      if (typeof v !== 'string') continue;
      const m = meta.get(k) ?? {};
      m[s.id] = [v];
      meta.set(k, m);
    }
  }
  const fields = [
    field('authors', 'Author', authors, order, chunks, true),
    field('tags', 'Tag', tags, order, chunks, true),
  ].filter((f): f is NonNullable<typeof f> => f !== null);
  const keys = [...meta.keys()].sort(
    (a, b) =>
      Object.keys(meta.get(b)!).length - Object.keys(meta.get(a)!).length ||
      a.toLowerCase().localeCompare(b.toLowerCase()),
  );
  for (const k of keys) {
    const f = field(`meta:${k}`, k, meta.get(k)!, order, chunks);
    if (f) fields.push(f);
  }
  return {
    db_id: dbId,
    source_count: sources.length,
    passage_count: sources.reduce((n, s) => n + s.chunk_count, 0),
    sources: sources.map((s) => ({
      id: s.id,
      title: s.title,
      authors: s.authors,
      tags: s.tags,
      metadata: Object.fromEntries(
        Object.entries(s.metadata).filter(([, v]) => typeof v === 'string'),
      ) as Record<string, string>,
      chunk_count: s.chunk_count,
    })),
    fields,
  };
}

// ---------------------------------------------------------------------------------------------- must contain
const APOS = /[\u2019\u2018\u02bc]/g;
const WORD = /[\p{L}\p{N}_]/u;

/** Lowercase, one apostrophe, single spaces: what passages and the typed text are reduced to before matching. */
export function foldText(text: string): string {
  return text.toLowerCase().replace(APOS, "'").split(/\s+/).filter(Boolean).join(' ');
}

function hasWhole(text: string, needle: string, left: boolean, right: boolean): boolean {
  let i = text.indexOf(needle);
  while (i !== -1) {
    const j = i + needle.length;
    const before = i === 0 ? '' : text[i - 1]!;
    const after = j >= text.length ? '' : text[j]!;
    if (
      (!left || before === '' || !WORD.test(before)) &&
      (!right || after === '' || !WORD.test(after))
    )
      return true;
    i = text.indexOf(needle, i + 1);
  }
  return false;
}

/** The engine's `must_contain` rule: whole words, case-insensitive; word = every word in any order, phrase = in a row. */
export function mustContainMatches(text: string, must: { text: string; mode: string }): boolean {
  const tokens = foldText(must.text).split(' ').filter(Boolean);
  const pieces = must.mode === 'phrase' ? [tokens.join(' ')] : [...new Set(tokens)];
  const t = foldText(text);
  return pieces.every((p) => hasWhole(t, p, WORD.test(p[0]!), WORD.test(p[p.length - 1]!)));
}
