// Saved labels mock (3B): /v2/databases/:id/labels, /v2/labels/:id and /v2/labels/:id/scores.
// Mirrors engine/wisp_slice/v2/labels.py with invented content: every passage gets a small made-up vector (mostly the
// book's own flavour plus a little of its own), the score is the mean of the examples minus the mean of the
// counter-examples, shown as a percentile among all the passages of the database. Names are unique per database.
import type { MockEngine, MockResponse } from '../engine';
import type { ExtContext } from './index';

interface Seed {
  field: string;
  field_label: string;
  value: string;
  label: string;
  others_as_counter: boolean;
  like_sources: string[];
  unlike_sources: string[];
  like_source_count: number;
  unlike_source_count: number;
}
interface LabelRec {
  id: string;
  db_id: string;
  name: string;
  description: string;
  like: string[];
  unlike: string[];
  seed: Seed | null;
  created_at: string;
  updated_at: string;
}
interface Point {
  chunk_id: string;
  source_id: string;
  seq: number;
}
interface State {
  labels: LabelRec[];
}

const MAX_EXAMPLES = 1000;
const DIM = 8;
const FEW = 5;
const MANY = 25;

function state(engine: MockEngine): State {
  const ext = engine.ext as Record<string, unknown>;
  let s = ext['labels'] as State | undefined;
  if (!s) {
    s = { labels: [] };
    ext['labels'] = s;
  }
  return s;
}

/** A tiny deterministic hash to a number in [0, 1). */
function unit(text: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

/** An invented unit vector: the book's flavour (3 numbers) plus something of the passage's own (5 numbers). */
function vectorOf(p: Point): number[] {
  const v: number[] = [];
  for (let i = 0; i < DIM; i++)
    v.push(i < 3 ? unit(p.source_id, i) * 2 - 1 : (unit(`${p.chunk_id}`, i) * 2 - 1) * 0.6);
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}

/** What the database's map holds: every embedded passage, in map order. Asking the core mock leaves no trace in its request log. */
function pointsOf(engine: MockEngine, dbId: string): Point[] | MockResponse {
  const before = engine.requests.length;
  const r = engine.handle('GET', `/v2/databases/${dbId}/map?edges=false`);
  engine.requests.length = before;
  if (r.status !== 200) return r;
  return (r.body as { points: Point[] }).points;
}

function facetsOf(engine: MockEngine, dbId: string) {
  const before = engine.requests.length;
  const r = engine.handle('GET', `/v2/databases/${dbId}/facets`);
  engine.requests.length = before;
  return r.status === 200
    ? (r.body as {
        sources: { id: string }[];
        fields: {
          key: string;
          label: string;
          values: { value: string; label: string; role: string; source_ids: string[] }[];
        }[];
      })
    : null;
}

function chunkOf(engine: MockEngine, id: string) {
  const before = engine.requests.length;
  const r = engine.handle('GET', `/v2/chunks/${id}`);
  engine.requests.length = before;
  const c = (
    r.body as { chunk?: { text: string; source_id: string; source_snapshot?: { title?: string } } }
  ).chunk;
  return {
    text: c?.text ?? '',
    source_id: c?.source_id ?? '',
    title: c?.source_snapshot?.title ?? '',
  };
}

function summary(l: LabelRec, ids = false) {
  const seed = l.seed
    ? {
        field: l.seed.field,
        field_label: l.seed.field_label,
        value: l.seed.value,
        label: l.seed.label,
        others_as_counter: l.seed.others_as_counter,
        like_source_count: l.seed.like_source_count,
        unlike_source_count: l.seed.unlike_source_count,
      }
    : null;
  return {
    id: l.id,
    db_id: l.db_id,
    name: l.name,
    description: l.description,
    like_count: l.like.length,
    unlike_count: l.unlike.length,
    seed,
    created_at: l.created_at,
    updated_at: l.updated_at,
    ...(ids ? { like: l.like, unlike: l.unlike } : {}),
  };
}

function idList(v: unknown, field: string): string[] | string {
  if (v === undefined || v === null) return [];
  if (
    !Array.isArray(v) ||
    v.length > MAX_EXAMPLES ||
    v.some((x) => typeof x !== 'string' || x === '')
  )
    return `${field} must be a list of up to ${MAX_EXAMPLES} passage ids.`;
  return [...new Set(v as string[])];
}

function confidence(like: number, unlike: number, seed: Seed | null) {
  const notes: string[] = [];
  let level: 'few' | 'some' | 'many' | 'book';
  if (seed) {
    level = 'book';
    notes.push(
      `Started from the books tagged “${seed.label || seed.value}”. A tag describes the book, not every passage, so most passages in those books will score low.`,
    );
  } else if (like < FEW) {
    level = 'few';
    notes.push(
      `Only ${like} example${like === 1 ? '' : 's'}: the ranking is rough. Five or more on each side gives a steadier one.`,
    );
  } else if (like < MANY) {
    level = 'some';
    notes.push('A fair ranking of passages like the examples. More examples steady it.');
  } else {
    level = 'many';
    notes.push(
      'A steady ranking of passages like the examples. It is still a ranking, not a yes or no.',
    );
  }
  if (unlike === 0)
    notes.push(
      'Add some “not these” passages: counter-examples separated the passages best in testing.',
    );
  return { level, notes };
}

function percentiles(scores: number[]): number[] {
  const order = scores.map((_, i) => i).sort((a, b) => scores[a]! - scores[b]! || a - b);
  const out = new Array<number>(scores.length).fill(0);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && scores[order[j + 1]!] === scores[order[i]!]) j++;
    for (let k = i; k <= j; k++)
      out[order[k]!] = ((i + j) / 2 / Math.max(order.length - 1, 1)) * 100;
    i = j + 1;
  }
  return out.map((x) => Math.round(x * 10) / 10);
}

function mean(vs: number[][]): number[] {
  const m = new Array<number>(DIM).fill(0);
  for (const v of vs) for (let i = 0; i < DIM; i++) m[i]! += v[i]! / vs.length;
  return m;
}

function scores(engine: MockEngine, l: LabelRec): MockResponse {
  const pts = pointsOf(engine, l.db_id);
  if (!Array.isArray(pts)) return pts;
  const at = new Map(pts.map((p, i) => [p.chunk_id, i]));
  const vec = pts.map(vectorOf);
  const gone = [...l.like, ...l.unlike].filter((c) => !at.has(c)).length;
  const exLike = l.like.filter((c) => at.has(c)).map((c) => at.get(c)!);
  const exUnlike = l.unlike.filter((c) => at.has(c)).map((c) => at.get(c)!);
  let like = new Set(exLike);
  let unlike = new Set(exUnlike);
  let seedLike = 0;
  let seedUnlike = 0;
  if (l.seed) {
    for (let i = 0; i < pts.length; i++) {
      if (l.seed.like_sources.includes(pts[i]!.source_id)) {
        like.add(i);
        seedLike++;
      } else if (l.seed.unlike_sources.includes(pts[i]!.source_id)) {
        unlike.add(i);
        seedUnlike++;
      }
    }
    unlike = new Set([...unlike].filter((i) => !like.has(i)));
  }
  if (like.size === 0)
    return engine.err(
      'undefined_label',
      'None of these examples can be used. Choose different passages.',
      422,
    );
  const d = mean([...like].map((i) => vec[i]!));
  if (unlike.size) {
    const u = mean([...unlike].map((i) => vec[i]!));
    for (let k = 0; k < DIM; k++) d[k]! -= u[k]!;
  }
  const norm = Math.hypot(...d);
  if (norm < 1e-9)
    return engine.err(
      'undefined_label',
      'These examples cancel each other out. Choose different passages.',
      422,
    );
  const raw = vec.map((v) => v.reduce((a, x, k) => a + (x * d[k]!) / norm, 0));
  const pct = percentiles(raw);
  const ticked = new Set([...exLike, ...exUnlike]);
  const ok = raw.map((_, i) => i).filter((i) => !ticked.has(i));
  ok.sort((a, b) => raw[b]! - raw[a]! || a - b);
  const entry = (i: number) => {
    const c = chunkOf(engine, pts[i]!.chunk_id);
    return {
      chunk_id: pts[i]!.chunk_id,
      source_id: pts[i]!.source_id,
      source_title: c.title,
      text: c.text,
      score: Math.round(raw[i]! * 1e6) / 1e6,
      percentile: pct[i]!,
    };
  };
  like = new Set(like);
  return engine.ok({
    label_id: l.id,
    db_id: l.db_id,
    model: engine.databases.find((d2) => d2.id === l.db_id)?.model ?? '',
    passage_count: pts.length,
    scored_count: pts.length,
    counts: {
      like: exLike.length,
      unlike: exUnlike.length,
      seed_like_passages: seedLike,
      seed_unlike_passages: seedUnlike,
      gone,
      licence: 0,
      used_like: like.size,
      used_unlike: unlike.size,
    },
    confidence: confidence(exLike.length, exUnlike.length, l.seed),
    percentile: pct,
    top: ok.slice(0, 10).map(entry),
    bottom: ok.slice(-10).reverse().map(entry),
  });
}

function taken(s: State, dbId: string, name: string, ignore = ''): boolean {
  return s.labels.some(
    (l) => l.db_id === dbId && l.id !== ignore && l.name.toLowerCase() === name.toLowerCase(),
  );
}

function checkIds(engine: MockEngine, dbId: string, ids: string[]): MockResponse | null {
  const pts = pointsOf(engine, dbId);
  if (!Array.isArray(pts)) return pts;
  const known = new Set(pts.map((p) => p.chunk_id));
  const missing = ids.filter((c) => !known.has(c));
  return missing.length
    ? engine.err('unknown_passage', 'Some passages are not in this database.', 422, {
        passage_ids: missing,
      })
    : null;
}

function seedOf(engine: MockEngine, dbId: string, raw: unknown): Seed | null | MockResponse {
  if (raw === undefined || raw === null) return null;
  const r = raw as { field?: unknown; value?: unknown; others_as_counter?: unknown };
  if (typeof r.field !== 'string' || typeof r.value !== 'string' || !r.field || !r.value)
    return engine.err('invalid_seed', 'A seed needs a source field and one of its values.', 422);
  const facets = facetsOf(engine, dbId);
  const f = facets?.fields.find((x) => x.key === r.field);
  const v = f?.values.find((x) => x.value === r.value && x.role === 'value');
  if (!facets || !f || !v)
    return engine.err('invalid_seed', 'No source in this database has that value.', 422, {
      field: r.field,
      value: r.value,
    });
  const others = r.others_as_counter !== false;
  const like = [...v.source_ids];
  const unlike = others ? facets.sources.map((s) => s.id).filter((id) => !like.includes(id)) : [];
  return {
    field: f.key,
    field_label: f.label,
    value: v.value,
    label: v.label,
    others_as_counter: others,
    like_sources: like,
    unlike_sources: unlike,
    like_source_count: like.length,
    unlike_source_count: unlike.length,
  };
}

const isResponse = (v: unknown): v is MockResponse =>
  typeof v === 'object' && v !== null && 'status' in v;

export function handle(engine: MockEngine, ctx: ExtContext): MockResponse | null {
  const { seg, method, body } = ctx;
  const s = state(engine);
  // ---- /databases/:id/labels
  if (seg[0] === 'databases' && seg[2] === 'labels' && seg.length === 3) {
    const dbId = seg[1]!;
    const db = engine.databases.find((d) => d.id === dbId);
    if (!db) return engine.nf('database', dbId);
    if (method === 'GET')
      return engine.ok({ labels: s.labels.filter((l) => l.db_id === dbId).map((l) => summary(l)) });
    if (method !== 'POST') return null;
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 200)
      return engine.bad('name must be text of 1–200 characters.', 'name');
    const like = idList(body.like, 'like');
    const unlike = idList(body.unlike, 'unlike');
    if (typeof like === 'string') return engine.bad(like, 'like');
    if (typeof unlike === 'string') return engine.bad(unlike, 'unlike');
    const seed = seedOf(engine, dbId, body.seed);
    if (isResponse(seed)) return seed;
    if (like.length === 0 && !seed)
      return engine.err(
        'no_examples',
        'Pick at least one passage that is like the label, or start it from a book tag.',
        422,
      );
    const bad = checkIds(engine, dbId, [...like, ...unlike]);
    if (bad) return bad;
    if (taken(s, dbId, name))
      return engine.err(
        'label_name_taken',
        'This database already has a label with that name.',
        409,
        { name },
      );
    const stamp = engine.stamp();
    const rec: LabelRec = {
      id: engine.id('lbl'),
      db_id: dbId,
      name,
      description: typeof body.description === 'string' ? body.description : '',
      like,
      unlike: unlike.filter((x) => !like.includes(x)),
      seed,
      created_at: stamp,
      updated_at: stamp,
    };
    s.labels.push(rec);
    return engine.ok({ label: summary(rec, true) }, 201);
  }
  // ---- /labels/:id[/scores]
  if (seg[0] !== 'labels' || seg.length < 2 || seg.length > 3) return null;
  const rec = s.labels.find((l) => l.id === seg[1]);
  if (!rec) return engine.nf('label', seg[1]!);
  if (seg.length === 3) return seg[2] === 'scores' && method === 'GET' ? scores(engine, rec) : null;
  if (method === 'GET') return engine.ok({ label: summary(rec, true) });
  if (method === 'DELETE') {
    s.labels = s.labels.filter((l) => l !== rec);
    return engine.ok({ kind: 'label', id: rec.id, deleted: true });
  }
  if (method !== 'PATCH') return null;
  let { like, unlike } = rec;
  const name = 'name' in body ? (typeof body.name === 'string' ? body.name.trim() : '') : rec.name;
  if (!name || name.length > 200)
    return engine.bad('name must be text of 1–200 characters.', 'name');
  if (taken(s, rec.db_id, name, rec.id))
    return engine.err(
      'label_name_taken',
      'This database already has a label with that name.',
      409,
      { name },
    );
  if ('like' in body) {
    const v = idList(body.like, 'like');
    if (typeof v === 'string') return engine.bad(v, 'like');
    like = v;
  }
  if ('unlike' in body) {
    const v = idList(body.unlike, 'unlike');
    if (typeof v === 'string') return engine.bad(v, 'unlike');
    unlike = v;
  }
  if ('unlike' in body && !('like' in body)) like = like.filter((x) => !unlike.includes(x));
  else unlike = unlike.filter((x) => !like.includes(x));
  let seed = rec.seed;
  if ('seed' in body) {
    const v = seedOf(engine, rec.db_id, body.seed);
    if (isResponse(v)) return v;
    seed = v;
  }
  if (like.length === 0 && !seed)
    return engine.err(
      'no_examples',
      'A label needs at least one passage that is like it, or a book tag to start from.',
      422,
    );
  if ('like' in body || 'unlike' in body) {
    const bad = checkIds(
      engine,
      rec.db_id,
      [...like, ...unlike].filter((x) => ![...rec.like, ...rec.unlike].includes(x)),
    );
    if (bad) return bad;
  }
  Object.assign(rec, {
    name,
    description:
      'description' in body && typeof body.description === 'string'
        ? body.description
        : rec.description,
    like,
    unlike,
    seed,
    updated_at: engine.stamp(),
  });
  return engine.ok({ label: summary(rec, true) });
}
