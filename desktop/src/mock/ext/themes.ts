// Theme words (R11 package 3A). Mirrors engine/wisp_slice/v2/themes.py and theme_words.py:
//   GET/POST /v2/databases/:id/theme-vocabulary          the word list's state, and preparing it (a `tjob_` job)
//   GET/POST /v2/databases/:id/themes, PATCH/DELETE /v2/themes/:id         saved themes
//   POST /v2/databases/:id/theme-words[/passages|/books|/leave-one-out|/axis]
// The mock has no embeddings, so every score is invented but steady: how many of a theme's words a passage uses, with a
// small fixed jitter per word. The words themselves are the mock library's own, so every word is traceable to its
// passages, and a theme made of the mock's words (sea, light, orchard, weather) finds them. Nothing here is real data.
import { fold, keynessWords, tokens } from '../keywords';
import type { MockEngine, MockResponse } from '../engine';
import type { ExtContext } from './index';

interface Row {
  id: string;
  source_id: string;
  seq: number;
  text: string;
  toks: string[];
  excluded: boolean;
}
interface Corpus {
  key: string;
  rows: Row[];
  books: string[];
  surface: Map<string, string>;
  total: Map<string, number>;
  npass: Map<string, number>;
  names: Set<string>;
}
interface Spec {
  phrases: string[];
  search: { text: string; top: number } | null;
  passage_ids: string[] | null;
  contrast: { mode: string; phrases: string[] };
}
interface Saved {
  id: string;
  db_id: string;
  name: string;
  spec: Spec;
  created_at: string;
  updated_at: string;
}
interface VocabRec {
  state: 'none' | 'building' | 'ready' | 'stale';
  job: string | null;
  words: number;
  built_at: string | null;
}
interface TJob {
  id: string;
  db_id: string;
  subject: string;
  created_ms: number;
  created_at: string;
  cancelled: boolean;
  total: number;
  words: number;
}
interface State {
  saved: Saved[];
  vocab: Map<string, VocabRec>;
  jobs: Map<string, TJob>;
  corpora: Map<string, Corpus>;
  seq: number;
}

type Json = Record<string, unknown>;
type Core = {
  chunkAt(db: unknown, i: number): { id: string; source_id: string; seq: number; text: string };
  effectiveChunks(db: unknown): number;
};

const CONTRAST_LABELS: Record<string, string> = {
  default: 'plain everyday writing',
  phrases: 'your own phrases',
  library: "the library's average passage",
  none: 'nothing (raw closeness)',
};
const PLAIN = new Set(['kitchen', 'ordinary', 'everyday', 'garden', 'tea', 'village', 'apple']);
const LICENCE = /gutenberg|licen[cs]e|copyright|redistribut/i;
const DEFAULT_LIMIT = 30;
const NOISE = 0.03;

function state(engine: MockEngine): State {
  const ext = engine.ext as Record<string, unknown>;
  let s = ext['themes'] as State | undefined;
  if (!s) {
    s = { saved: [], vocab: new Map(), jobs: new Map(), corpora: new Map(), seq: 0 };
    ext['themes'] = s;
  }
  return s;
}

/** A steady pseudo-random number in [0, 1) for a string. */
function jitter(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
}
const round = (v: number, d = 4) => Math.round(v * 10 ** d) / 10 ** d;

function corpusOf(engine: MockEngine, db: { id: string; embedded_ids: string[] }): Corpus | null {
  const core = engine as unknown as Core;
  const n = core.effectiveChunks(db);
  if (n === 0) return null;
  const s = state(engine);
  const key = `${db.id}|${n}`;
  const hit = s.corpora.get(db.id);
  if (hit && hit.key === key) return hit;
  const rows: Row[] = [];
  const surface = new Map<string, string>();
  const total = new Map<string, number>();
  const npass = new Map<string, number>();
  const capital = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const c = core.chunkAt(db, i);
    const excluded = LICENCE.test(c.text);
    const toks = excluded ? [] : tokens(c.text);
    for (const w of c.text.matchAll(/(?<![.!?]\s)(?<!^)\b[A-Z][a-z]{2,}\b/g)) {
      const f = fold(w[0].toLowerCase());
      capital.set(f, (capital.get(f) ?? 0) + 1);
    }
    for (const w of new Set(toks)) npass.set(w, (npass.get(w) ?? 0) + 1);
    for (const w of toks) {
      total.set(w, (total.get(w) ?? 0) + 1);
      if (!surface.has(w)) surface.set(w, w);
    }
    rows.push({ id: c.id, source_id: c.source_id, seq: c.seq, text: c.text, toks, excluded });
  }
  const names = new Set(
    [...capital].filter(([w, k]) => k >= 2 && k >= 0.6 * (total.get(w) ?? 1)).map(([w]) => w),
  );
  const out: Corpus = {
    key,
    rows,
    books: [...new Set(rows.map((r) => r.source_id))],
    surface,
    total,
    npass,
    names,
  };
  s.corpora.set(db.id, out);
  return out;
}

const title = (engine: MockEngine, id: string) =>
  engine.sources.find((x) => x.id === id)?.title ?? id;

function parseSpec(engine: MockEngine, raw: unknown): Spec | MockResponse {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Json) : null;
  if (!r)
    return engine.err(
      'invalid_theme',
      'Give the theme some phrases, the top passages of a search, or passages.',
      422,
    );
  const phrases = Array.isArray(r['phrases'])
    ? (r['phrases'] as unknown[])
        .filter((p): p is string => typeof p === 'string')
        .map((p) => p.replace(/\s+/g, ' ').trim())
        .filter((p, i, a) => p && a.findIndex((q) => q.toLowerCase() === p.toLowerCase()) === i)
    : [];
  if (phrases.length > 40)
    return engine.err('invalid_theme', 'phrases must be a list of up to 40 phrases.', 422);
  const s = r['search'] as Json | null | undefined;
  const text =
    typeof s?.['text'] === 'string' ? (s['text'] as string).replace(/\s+/g, ' ').trim() : '';
  const top = typeof s?.['top'] === 'number' ? (s['top'] as number) : 200;
  if (s && (!text || top < 20 || top > 1000))
    return engine.err('invalid_theme', 'The search text must be 1 to 300 characters.', 422);
  const ids =
    Array.isArray(r['passage_ids']) && (r['passage_ids'] as unknown[]).length > 0
      ? (r['passage_ids'] as string[])
      : null;
  if (phrases.length === 0 && !s && !ids)
    return engine.err(
      'theme_needs_anchor',
      'Give the theme some phrases, the top passages of a search, or passages.',
      422,
    );
  const c = r['contrast'] as Json | null | undefined;
  const mode = typeof c?.['mode'] === 'string' ? (c['mode'] as string) : 'default';
  if (!['default', 'phrases', 'library', 'none'].includes(mode))
    return engine.err(
      'invalid_theme',
      'contrast.mode must be one of default, phrases, library, none.',
      422,
    );
  const cp = Array.isArray(c?.['phrases'])
    ? (c['phrases'] as unknown[]).filter(
        (p): p is string => typeof p === 'string' && p.trim() !== '',
      )
    : [];
  if (mode === 'phrases' && cp.length === 0)
    return engine.err(
      'invalid_theme',
      'Give the contrast at least one phrase, or choose another contrast.',
      422,
    );
  return {
    phrases,
    search: s ? { text, top } : null,
    passage_ids: ids,
    contrast: { mode, phrases: mode === 'phrases' ? cp : [] },
  };
}

interface Scored {
  spec: Spec;
  q: Set<string>;
  c: number[];
  lift: number[];
  mean: Map<string, number>;
  info: Json;
  savedId: string | null;
}

function themeOf(
  engine: MockEngine,
  db: { id: string },
  co: Corpus,
  body: Json,
): Scored | MockResponse {
  const s = state(engine);
  let spec: Spec | MockResponse;
  let savedId: string | null = null;
  if (typeof body['theme_id'] === 'string') {
    const t = s.saved.find((x) => x.id === body['theme_id']);
    if (!t) return engine.nf('theme', String(body['theme_id']));
    if (t.db_id !== db.id)
      return engine.err('invalid_theme', 'That theme belongs to another database.', 422);
    spec = t.spec;
    savedId = t.id;
  } else {
    if (body['theme'] === undefined || body['theme'] === null)
      return engine.bad('Give a theme or a theme_id.', 'theme');
    spec = parseSpec(engine, body['theme']);
  }
  if ('status' in spec) return spec;
  const q = new Set<string>();
  for (const p of [...spec.phrases, spec.search?.text ?? '']) for (const w of tokens(p)) q.add(w);
  const known = new Map(co.rows.map((r) => [r.id, r]));
  if (spec.passage_ids) {
    const unknown = spec.passage_ids.filter((x) => !known.has(x));
    if (unknown.length > 0)
      return engine.err('unknown_passage', 'Some passages are not in this database.', 422, {
        passage_ids: unknown.slice(0, 20),
      });
    for (const id of spec.passage_ids) for (const w of known.get(id)!.toks) q.add(w);
  }
  const contrast = new Set<string>(
    spec.contrast.mode === 'default' ? PLAIN : spec.contrast.phrases.flatMap((p) => tokens(p)),
  );
  const c = co.rows.map((r) => {
    if (r.excluded) return 0;
    const hit = r.toks.filter((w) => q.has(w)).length / Math.max(r.toks.length, 1);
    const off = r.toks.filter((w) => contrast.has(w)).length / Math.max(r.toks.length, 1);
    return round(hit * 1.2 - off * 0.6 + 0.04 * jitter(r.id + [...q].join()), 5);
  });
  const sum = new Map<string, [number, number]>();
  co.rows.forEach((r, i) => {
    if (r.excluded) return;
    const [a, b] = sum.get(r.source_id) ?? [0, 0];
    sum.set(r.source_id, [a + c[i]!, b + 1]);
  });
  const mean = new Map([...sum].map(([k, [a, b]]) => [k, a / Math.max(b, 1)]));
  const lift = co.rows.map((r, i) => (r.excluded ? 0 : c[i]! - (mean.get(r.source_id) ?? 0)));
  const items =
    (spec.phrases.length || 0) +
    (spec.search ? Math.min(spec.search.top, co.rows.length) : 0) +
    (spec.passage_ids?.length ?? 0);
  const info = {
    phrases: spec.phrases,
    search: spec.search
      ? {
          text: spec.search.text,
          top: spec.search.top,
          passages: Math.min(spec.search.top, co.rows.length),
        }
      : null,
    passages:
      (spec.search ? Math.min(spec.search.top, co.rows.length) : 0) +
      (spec.passage_ids?.length ?? 0),
    contrast: {
      mode: spec.contrast.mode,
      label: CONTRAST_LABELS[spec.contrast.mode],
      phrases:
        spec.contrast.mode === 'default'
          ? [
              'realist literary fiction',
              'a story about ordinary everyday life',
              'a pastoral nature poem',
              'a historical romance novel',
            ]
          : spec.contrast.phrases,
    },
    anchor_items: items,
    recommended_phrases: [8, 12],
  };
  return { spec, q, c, lift, mean, info, savedId };
}

const isResp = (v: unknown): v is MockResponse =>
  typeof v === 'object' && v !== null && 'status' in v && 'body' in v;

function vocabOf(engine: MockEngine, dbId: string): VocabRec {
  const s = state(engine);
  let v = s.vocab.get(dbId);
  if (!v) {
    v = { state: 'none', job: null, words: 0, built_at: null };
    s.vocab.set(dbId, v);
  }
  settle(engine, v);
  return v;
}

function settle(engine: MockEngine, v: VocabRec): void {
  if (v.state !== 'building' || !v.job) return;
  const j = state(engine).jobs.get(v.job);
  if (!j) return;
  if (j.cancelled) {
    v.state = 'none';
    v.job = null;
  } else if (engine.now() - j.created_ms >= engine.jobDurationMs) {
    v.state = 'ready';
    v.words = j.words;
    v.built_at = engine.iso();
    v.job = null;
  }
}

function jobView(engine: MockEngine, j: TJob) {
  const p = Math.min(
    1,
    Math.max(0, (engine.now() - j.created_ms) / Math.max(engine.jobDurationMs, 1)),
  );
  const status = j.cancelled ? 'cancelled' : p >= 1 ? 'completed' : 'running';
  const stamp = engine.iso();
  return {
    id: j.id,
    db_id: '',
    zine_id: null,
    kind: 'theme_vocabulary',
    status,
    progress: {
      stage: status === 'completed' ? 'complete' : 'embedding words',
      completed: status === 'completed' ? j.total : Math.floor(p * j.total),
      total: j.total,
      subject: j.subject,
    },
    error: j.cancelled ? { code: 'job_cancelled', message: 'The job was cancelled.' } : null,
    result:
      status === 'completed'
        ? {
            db_id: j.db_id,
            words: j.words,
            embedded: j.words,
            reused: 0,
            bytes: j.words * 1536,
            seconds: 1.5,
          }
        : null,
    created_at: j.created_at,
    started_at: j.created_at,
    finished_at: status === 'running' ? null : stamp,
    updated_at: stamp,
  };
}

function vocabStatus(engine: MockEngine, db: { id: string; model: string; chunk_count: number }) {
  const v = vocabOf(engine, db.id);
  const s = state(engine);
  const job = v.job ? s.jobs.get(v.job) : null;
  return {
    db_id: db.id,
    status: v.state,
    words: v.state === 'ready' ? v.words : 0,
    bytes: v.state === 'ready' ? v.words * 1536 : 0,
    built_at: v.built_at,
    seconds: v.state === 'ready' ? 1.5 : null,
    model: db.model,
    estimated_words: Math.round(db.chunk_count * 0.53),
    estimated_seconds: Math.round((db.chunk_count * 0.53) / 230) + 1,
    passages: db.chunk_count,
    job: job ? jobView(engine, job) : null,
    error: null,
  };
}

function percentile(ref: number[], v: number): number {
  if (ref.length === 0) return 0;
  let n = 0;
  for (const x of ref) if (x <= v) n++;
  return Math.round((1000 * n) / ref.length) / 10;
}

interface Item {
  word: string;
  uses: number;
  passages: number;
  percentile: number;
  score: number;
  name: boolean;
  once: boolean;
  steady: boolean | null;
  context?: number;
  rest_uses?: number;
}

function topN<T>(xs: T[], key: (x: T) => number, n: number): T[] {
  return [...xs].sort((a, b) => key(b) - key(a)).slice(0, n);
}

function words(
  engine: MockEngine,
  db: { id: string; model: string; chunk_count: number },
  co: Corpus,
  body: Json,
): MockResponse {
  const allowed = [
    'theme',
    'theme_id',
    'source_id',
    'limit',
    'include_once',
    'hide_names',
    'stability',
  ];
  const extra = Object.keys(body).filter((k) => !allowed.includes(k));
  if (extra.length > 0)
    return engine.err('invalid_request', 'The request contains unsupported fields.', 422, {
      fields: extra,
    });
  const limit = body['limit'] ?? DEFAULT_LIMIT;
  if (!Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > 100)
    return engine.bad('limit must be an integer from 1 to 100.', 'limit');
  for (const k of ['include_once', 'hide_names'])
    if (body[k] !== undefined && typeof body[k] !== 'boolean')
      return engine.bad(`${k} must be true or false.`, k);
  const includeOnce = body['include_once'] === true;
  const hideNames = body['hide_names'] === true;
  const th = themeOf(engine, db, co, body);
  if (isResp(th)) return th;
  const book = typeof body['source_id'] === 'string' ? (body['source_id'] as string) : null;
  if (book !== null && !co.books.includes(book))
    return engine.err('unknown_source', 'That book is not in this database.', 422, {
      source_id: book,
    });
  const v = vocabOf(engine, db.id);
  const ready = v.state === 'ready';
  const inBook = (i: number) => book === null || co.rows[i]!.source_id === book;

  // per word, in scope: uses, passages, the passages' mean closeness and mean lift
  const stat = new Map<string, { uses: number; pass: number; c: number; lift: number }>();
  co.rows.forEach((r, i) => {
    if (r.excluded || !inBook(i)) return;
    const seen = new Set<string>();
    for (const w of r.toks) {
      const e = stat.get(w) ?? { uses: 0, pass: 0, c: 0, lift: 0 };
      e.uses++;
      if (!seen.has(w)) {
        seen.add(w);
        e.pass++;
        e.c += th.c[i]!;
        e.lift += th.lift[i]!;
      }
      stat.set(w, e);
    }
  });
  const K = 5;
  const entries = [...stat].map(([w, e]) => ({
    w,
    ...e,
    bare: round((e.c / e.pass) * 4 + (th.q.has(w) ? 0.6 : 0) + 0.2 * jitter(w), 4),
    ctx: round((e.lift / (e.pass + K)) * 4, 4),
  }));
  const names = co.names;
  const usable = entries.filter(
    (e) => (!hideNames || !names.has(e.w)) && (includeOnce || (co.total.get(e.w) ?? 0) >= 2),
  );
  const refBare = entries
    .filter((e) => (co.total.get(e.w) ?? 0) >= 2 && !names.has(e.w))
    .map((e) => e.bare)
    .sort((a, b) => a - b);
  const refCtx = entries
    .filter((e) => (co.total.get(e.w) ?? 0) >= 2 && !names.has(e.w))
    .map((e) => e.ctx)
    .sort((a, b) => a - b);
  const bareRank = new Map(topN(usable, (e) => e.bare, 100).map((e, i) => [e.w, i]));
  const wholeLibrary = book === null;
  const stable = (w: string, rank: number | undefined) =>
    !wholeLibrary ? null : rank !== undefined && rank < 12 ? true : jitter(`s${w}`) < 0.3;
  const item = (
    e: (typeof entries)[number],
    score: number,
    pct: number,
    steady: boolean | null,
    extraCtx: boolean,
  ): Item => ({
    word: co.surface.get(e.w) ?? e.w,
    uses: e.uses,
    passages: e.pass,
    percentile: pct,
    score: round(score),
    name: names.has(e.w),
    once: (co.total.get(e.w) ?? 0) <= 1,
    steady,
    ...(extraCtx ? { context: round(e.c / e.pass) } : {}),
  });
  const lim = limit as number;
  const stabilityOn = body['stability'] !== false;
  const sounds = ready
    ? {
        available: true,
        words: topN(usable, (e) => e.bare, lim).map((e) =>
          item(
            e,
            e.bare,
            percentile(refBare, e.bare),
            stabilityOn ? stable(e.w, bareRank.get(e.w)) : null,
            false,
          ),
        ),
      }
    : {
        available: false,
        words: [] as Item[],
        reason:
          v.state === 'building'
            ? 'The word list is being prepared.'
            : v.state === 'stale'
              ? 'The passages changed since the word list was prepared. Prepare it again.'
              : 'The word list has not been prepared for this database yet.',
      };
  const ctxPool = usable.filter((e) => (wholeLibrary ? e.pass >= 3 : e.pass >= 1));
  const ctxRank = new Map(topN(ctxPool, (e) => e.ctx, 100).map((e, i) => [e.w, i]));
  const used = {
    available: true,
    words: topN(ctxPool, (e) => e.ctx, lim).map((e) =>
      item(
        e,
        e.ctx,
        percentile(refCtx, e.ctx),
        stabilityOn ? stable(e.w, ctxRank.get(e.w)) : null,
        !wholeLibrary,
      ),
    ),
  };
  // keyness of the theme's top passages against the rest
  const live = co.rows.map((r, i) => ({ r, i })).filter(({ r, i }) => !r.excluded && inBook(i));
  const nPick =
    live.length >= 2
      ? Math.max(
          1,
          Math.min(
            wholeLibrary
              ? Math.round(Math.min(1000, Math.max(10, 0.011 * live.length)))
              : Math.ceil(0.1 * live.length),
            Math.floor(live.length / 2),
          ),
        )
      : 0;
  const picked = new Set(topN(live, ({ i }) => th.c[i]!, nPick).map(({ i }) => i));
  const key =
    nPick > 0
      ? keynessWords(
          live.map(({ r }) => r.text),
          live.map(({ i }) => picked.has(i)),
          lim,
        )
      : { words: [], selectionWords: 0, restWords: 0 };
  const zs = key.words.map((w) => w.score).sort((a, b) => a - b);
  const stands = {
    available: true,
    words: key.words.map((w): Item => ({
      word: w.word,
      uses: w.count,
      passages: w.passages,
      percentile: percentile(zs.length ? [0, ...zs] : [0], w.score),
      score: w.score,
      name: names.has(fold(w.word)),
      once: (co.total.get(fold(w.word)) ?? 0) <= 1,
      steady: null,
      rest_uses: w.rest_count,
    })),
    selection: { passages: nPick, of: live.length },
  };
  const phrases = th.spec.phrases.length;
  const label =
    phrases >= 8 || th.spec.search ? 'steady' : phrases >= 4 ? 'fairly steady' : 'wobbly';
  const agreement =
    th.spec.search || phrases >= 2
      ? round(Math.min(0.5, 0.06 * phrases + (th.spec.search ? 0.25 : 0)), 3)
      : null;
  const stability = stabilityOn
    ? agreement === null
      ? {
          label: 'wobbly',
          agreement: null,
          shared: null,
          draws: 0,
          note: 'One phrase cannot be re-sampled, and a single phrase is a poor anchor: add more phrases or use the top passages of a search.',
        }
      : {
          label,
          agreement,
          shared: Math.round(((agreement * 2) / (1 + agreement)) * 50),
          draws: 80,
          note:
            label === 'steady'
              ? 'Different halves of the anchor find mostly the same words.'
              : label === 'wobbly'
                ? 'Different halves of the anchor find different words. Add phrases, or use the top passages of a search.'
                : 'Different halves of the anchor agree on part of the list. Trust the words marked steady.',
        }
    : null;
  const topPass = topN(live, ({ i }) => th.c[i]!, 8).map(({ r, i }, k) => ({
    rank: k + 1,
    chunk_id: r.id,
    source_id: r.source_id,
    source_title: title(engine, r.source_id),
    seq: r.seq,
    score: th.c[i]!,
    text: r.text,
  }));
  let weak: Json | null = null;
  let best: unknown = null;
  if (book !== null) {
    const strengths = co.books.map((b) => {
      const vs = co.rows
        .map((r, i) => ({ r, i }))
        .filter(({ r }) => r.source_id === b && !r.excluded)
        .map(({ i }) => th.c[i]!)
        .sort((a, z) => z - a);
      return vs.slice(0, 10).reduce((a, z) => a + z, 0) / Math.max(Math.min(vs.length, 10), 1);
    });
    const sorted = [...strengths].sort((a, z) => a - z);
    const mid = sorted[Math.floor(sorted.length / 2)] ?? 0;
    const top = sorted[Math.min(sorted.length - 1, Math.floor(0.9 * sorted.length))] ?? mid;
    const mine = strengths[co.books.indexOf(book)] ?? 0;
    const rel = top - mid > 1e-9 ? (mine - mid) / (top - mid) : 0;
    const bestWords = ready
      ? topN(
          usable.filter((e) => e.pass >= 1),
          (e) => e.bare + e.ctx,
          lim,
        )
      : [];
    const isWeak = co.books.length >= 5 && rel < 1 / 3;
    weak = {
      strength: round(mine),
      middle: round(mid),
      strong: round(top),
      relative: round(rel, 3),
      rank: 1 + strengths.filter((x) => x > mine).length,
      of: co.books.length,
      weak: isWeak,
      reason: isWeak
        ? 'This book has little of the theme: its best passages are no closer to it than ordinary ones.'
        : '',
    };
    best = ready
      ? {
          available: true,
          words: bestWords.map((e) =>
            item(e, e.bare + e.ctx, percentile(refBare, e.bare), null, true),
          ),
        }
      : { available: false, words: [], reason: sounds.reason };
  }
  return engine.ok({
    db_id: db.id,
    theme_id: th.savedId,
    theme: th.info,
    scope: scopeOf(engine, co, book),
    vocabulary: {
      status: v.state,
      words: v.state === 'ready' ? v.words : 0,
      estimated_seconds: Math.round((db.chunk_count * 0.53) / 230) + 1,
      estimated_words: Math.round(db.chunk_count * 0.53),
    },
    licence: {
      passages_left_out: co.rows.filter((r) => r.excluded).length,
      reasons: co.rows.some((r) => r.excluded)
        ? { licence: co.rows.filter((r) => r.excluded).length }
        : {},
    },
    settings: { limit: lim, include_once: includeOnce, hide_names: hideNames },
    lists: { sounds_like: sounds, used_where: used, stands_out: stands },
    top_passages: topPass,
    weak,
    stability,
    best_in_book: best,
  });
}

function scopeOf(engine: MockEngine, co: Corpus, book: string | null) {
  return book === null
    ? {
        kind: 'library',
        source_id: null,
        title: null,
        passages: co.rows.filter((r) => !r.excluded).length,
        books: co.books.length,
      }
    : {
        kind: 'book',
        source_id: book,
        title: title(engine, book),
        passages: co.rows.filter((r) => r.source_id === book && !r.excluded).length,
        books: co.books.length,
      };
}

function snippet(text: string, word: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= 180) return flat;
  const at = flat.toLowerCase().indexOf(word.toLowerCase());
  const end = Math.min(flat.length, Math.max(0, at - 90) + 180);
  const start = Math.max(0, end - 180);
  return `${start > 0 ? '…' : ''}${flat.slice(start, end).trim()}${end < flat.length ? '…' : ''}`;
}

function termOf(engine: MockEngine, co: Corpus, word: unknown): string | MockResponse {
  if (typeof word !== 'string' || word.trim() === '')
    return engine.bad('word must be a word.', 'word');
  const t = fold(word.trim().toLowerCase());
  if (!co.total.has(t))
    return engine.err('word_not_found', "That word is not used in this database's passages.", 404, {
      word,
    });
  return t;
}

export function handle(engine: MockEngine, ctx: ExtContext): MockResponse | null {
  const [head, second, third, fourth] = ctx.seg;
  const s = state(engine);
  if (head === 'jobs' && second?.startsWith('tjob_') && ctx.seg.length === 2) {
    const j = s.jobs.get(second);
    if (!j) return engine.err('job_not_found', 'No such job.', 404, null);
    if (ctx.method === 'DELETE') j.cancelled = true;
    const v = s.vocab.get(j.db_id);
    if (v) settle(engine, v);
    return engine.ok({ job: jobView(engine, j) });
  }
  if (head === 'themes' && second && ctx.seg.length === 2) {
    const t = s.saved.find((x) => x.id === second);
    if (!t) return engine.nf('theme', second);
    if (ctx.method === 'DELETE') {
      s.saved.splice(s.saved.indexOf(t), 1);
      return engine.ok({ id: t.id, deleted: true });
    }
    if (ctx.method === 'PATCH') {
      const b = ctx.body;
      let name = t.name;
      if ('name' in b) {
        name = typeof b['name'] === 'string' ? b['name'].trim() : '';
        if (!name || name.length > 120)
          return engine.bad('name must be text of 1–120 characters.', 'name');
      }
      if (
        s.saved.some(
          (x) =>
            x.id !== t.id && x.db_id === t.db_id && x.name.toLowerCase() === name.toLowerCase(),
        )
      )
        return engine.err(
          'theme_name_taken',
          `This database already has a theme called "${name}".`,
          409,
        );
      if ('spec' in b) {
        const spec = parseSpec(engine, b['spec']);
        if (isResp(spec)) return spec;
        t.spec = spec;
      }
      t.name = name;
      t.updated_at = engine.iso();
      return engine.ok({ theme: t });
    }
    return null;
  }
  if (head !== 'databases' || !second || third === undefined) return null;
  if (!third.startsWith('theme')) return null;
  const db = engine.databases.find((d) => d.id === second);
  if (!db) return engine.nf('database', second);
  const co = corpusOf(engine, db);
  if (third === 'theme-vocabulary' && ctx.seg.length === 3) {
    if (ctx.method === 'GET') {
      return engine.ok(vocabStatus(engine, db));
    }
    if (ctx.method === 'POST') {
      if (!co)
        return engine.err('database_empty', 'This database has no embedded passages yet.', 409);
      const v = vocabOf(engine, db.id);
      if (v.state === 'building' && v.job)
        return engine.ok({ job: jobView(engine, s.jobs.get(v.job)!) }, 202);
      s.seq += 1;
      const j: TJob = {
        id: `tjob_mock${String(s.seq).padStart(4, '0')}`,
        db_id: db.id,
        subject: db.title,
        created_ms: engine.now(),
        created_at: engine.iso(),
        cancelled: false,
        total: co.total.size,
        words: co.total.size,
      };
      s.jobs.set(j.id, j);
      v.state = 'building';
      v.job = j.id;
      return engine.ok({ job: jobView(engine, j) }, 202);
    }
    return null;
  }
  if (third === 'themes' && ctx.seg.length === 3) {
    if (ctx.method === 'GET')
      return engine.ok({ themes: s.saved.filter((t) => t.db_id === db.id) });
    if (ctx.method === 'POST') {
      const b = ctx.body;
      const name = typeof b['name'] === 'string' ? b['name'].trim() : '';
      if (!name || name.length > 120)
        return engine.bad('name must be text of 1–120 characters.', 'name');
      const spec = parseSpec(engine, b['spec']);
      if (isResp(spec)) return spec;
      if (s.saved.some((x) => x.db_id === db.id && x.name.toLowerCase() === name.toLowerCase()))
        return engine.err(
          'theme_name_taken',
          `This database already has a theme called "${name}".`,
          409,
        );
      s.seq += 1;
      const stamp = engine.iso();
      const t: Saved = {
        id: `thm_mock${String(s.seq).padStart(4, '0')}`,
        db_id: db.id,
        name,
        spec,
        created_at: stamp,
        updated_at: stamp,
      };
      s.saved.push(t);
      return engine.ok({ theme: t }, 201);
    }
    return null;
  }
  if (ctx.method !== 'POST') return null;
  if (!co) return engine.err('database_empty', 'This database has no embedded chunks yet.', 409);
  const body = ctx.body;
  if (third === 'theme-words' && ctx.seg.length === 3) return words(engine, db, co, body);
  if (third !== 'theme-words' || ctx.seg.length !== 4) return null;
  if (fourth === 'axis') return axis(engine, db, co, body);
  const th =
    fourth === 'passages' || fourth === 'books' || fourth === 'leave-one-out'
      ? themeOf(engine, db, co, body)
      : null;
  if (th === null) return null;
  if (isResp(th)) return th;
  if (fourth === 'leave-one-out') {
    const id = body['chunk_id'];
    const row = co.rows.find((r) => r.id === id);
    if (typeof id !== 'string' || !row)
      return engine.err('unknown_passage', 'That passage is not in this database.', 422, {
        field: 'chunk_id',
      });
    const spans = [...row.text.matchAll(/[^\W\d_]+/gu)];
    const out = new Map<
      string,
      { word: string; drop: number; count: number; spans: [number, number][] }
    >();
    for (const m of spans) {
      const raw = m[0].toLowerCase();
      if (tokens(raw).length === 0) continue;
      const e = out.get(raw) ?? { word: raw, drop: 0, count: 0, spans: [] };
      e.drop += (th.q.has(fold(raw)) ? 0.012 : 0.0005) + 0.002 * (jitter(raw) - 0.5);
      e.count++;
      e.spans.push([m.index!, m.index! + m[0].length]);
      out.set(raw, e);
    }
    const sd = 0.0015;
    const wordsOut = [...out.values()]
      .sort((a, b) => b.drop - a.drop || (a.word < b.word ? -1 : 1))
      .map((e) => {
        const isName = co.names.has(fold(e.word));
        return { ...e, drop: round(e.drop, 5), name: isName, clear: !isName && e.drop > 2 * sd };
      });
    const ref = th.c.filter((_, i) => !co.rows[i]!.excluded).sort((a, b) => a - b);
    const base = th.c[co.rows.indexOf(row)]!;
    return engine.ok({
      db_id: db.id,
      chunk_id: row.id,
      source_id: row.source_id,
      source_title: title(engine, row.source_id),
      text: row.text,
      base: round(base),
      percentile: percentile(ref, base),
      noise: { mean: 0, sd, words: 12, sds: 2 },
      words: wordsOut,
    });
  }
  const t = termOf(engine, co, body['word']);
  if (isResp(t)) return t;
  const surface = co.surface.get(t) ?? t;
  const rows = co.rows
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => !r.excluded && r.toks.includes(t));
  if (fourth === 'passages') {
    const book = typeof body['source_id'] === 'string' ? (body['source_id'] as string) : null;
    const limit = typeof body['limit'] === 'number' ? (body['limit'] as number) : 8;
    const mine = rows.filter(({ r }) => book === null || r.source_id === book);
    return engine.ok({
      db_id: db.id,
      word: surface,
      total: mine.length,
      uses: co.total.get(t) ?? 0,
      name: co.names.has(t),
      passages: topN(mine, ({ i }) => th.lift[i]!, limit).map(({ r, i }) => ({
        chunk_id: r.id,
        source_id: r.source_id,
        source_title: title(engine, r.source_id),
        seq: r.seq,
        lift: round(th.lift[i]!),
        score: th.c[i]!,
        text: snippet(r.text, surface),
      })),
    });
  }
  // books
  const min = typeof body['min_passages'] === 'number' ? (body['min_passages'] as number) : 3;
  const by = new Map<string, { n: number; lift: number; best: number; uses: number }>();
  for (const { r, i } of rows) {
    const e = by.get(r.source_id) ?? { n: 0, lift: 0, best: -9, uses: 0 };
    e.n++;
    e.lift += th.lift[i]!;
    e.uses += r.toks.filter((w) => w === t).length;
    if (th.lift[i]! > e.best) e.best = th.lift[i]!;
    by.set(r.source_id, e);
  }
  const books = [...by]
    .filter(([, e]) => e.n >= min)
    .map(([sid, e]) => {
      const bestRow = rows
        .filter(({ r }) => r.source_id === sid)
        .sort((a, b) => th.lift[b.i]! - th.lift[a.i]!)[0]!;
      return {
        source_id: sid,
        source_title: title(engine, sid),
        passages: e.n,
        uses: e.uses,
        lift: round(e.lift / e.n),
        mean: round(e.lift / e.n + (th.mean.get(sid) ?? 0)),
        reliable: e.n >= 5,
        best: {
          chunk_id: bestRow.r.id,
          text: snippet(bestRow.r.text, surface),
          score: th.c[bestRow.i]!,
        },
      };
    })
    .sort((a, b) => b.lift - a.lift || (a.source_title < b.source_title ? -1 : 1));
  const lifts = books.map((b) => b.lift);
  const mean = lifts.reduce((a, b) => a + b, 0) / Math.max(lifts.length, 1);
  return engine.ok({
    db_id: db.id,
    word: surface,
    name: co.names.has(t),
    books,
    skipped_books: by.size - books.length,
    min_passages: min,
    noise: NOISE,
    spread:
      lifts.length > 1
        ? round(Math.sqrt(lifts.reduce((a, b) => a + (b - mean) ** 2, 0) / lifts.length))
        : 0,
  });
}

function axis(
  engine: MockEngine,
  db: { id: string; model: string; chunk_count: number },
  co: Corpus,
  body: Json,
): MockResponse {
  const neg = body['negative'];
  const pos = body['positive'];
  for (const [name, v] of [
    ['negative', neg],
    ['positive', pos],
  ] as const)
    if (typeof v !== 'string' || v.trim() === '' || v.length > 300)
      return engine.bad(`${name} must be a short phrase.`, name);
  const bins = (body['bins'] as number | undefined) ?? 10;
  const per = (body['per_bin'] as number | undefined) ?? 3;
  const book = typeof body['source_id'] === 'string' ? (body['source_id'] as string) : null;
  if (book !== null && !co.books.includes(book))
    return engine.err('unknown_source', 'That book is not in this database.', 422, {
      source_id: book,
    });
  const v = vocabOf(engine, db.id);
  if (v.state !== 'ready')
    return engine.err('vocabulary_missing', 'Prepare the word list for this database first.', 409, {
      vocabulary: {
        status: v.state,
        words: 0,
        estimated_seconds: 1,
        estimated_words: Math.round(db.chunk_count * 0.53),
      },
    });
  const n = new Set(tokens(String(neg)));
  const p = new Set(tokens(String(pos)));
  if (n.size === 0 && p.size === 0)
    return engine.err(
      'undefined_query',
      'These two ends produce no axis. Choose different words.',
      422,
    );
  if (String(neg).trim().toLowerCase() === String(pos).trim().toLowerCase())
    return engine.err(
      'undefined_query',
      'These two ends produce no axis. Choose different words.',
      422,
    );
  // a word leans toward the end whose words it keeps company with
  const lean = new Map<string, { pos: number; neg: number; uses: number; pass: number }>();
  co.rows.forEach((r) => {
    if (r.excluded || (book !== null && r.source_id !== book)) return;
    const hp = r.toks.filter((w) => p.has(w)).length;
    const hn = r.toks.filter((w) => n.has(w)).length;
    const seen = new Set<string>();
    for (const w of r.toks) {
      const e = lean.get(w) ?? { pos: 0, neg: 0, uses: 0, pass: 0 };
      e.uses++;
      if (!seen.has(w)) {
        seen.add(w);
        e.pass++;
        e.pos += hp;
        e.neg += hn;
      }
      lean.set(w, e);
    }
  });
  const all = [...lean]
    .filter(([w]) => (co.total.get(w) ?? 0) >= 2)
    .map(([w, e]) => ({
      w,
      e,
      value: round(
        ((e.pos - e.neg) / Math.max(e.pass, 1)) * 0.5 +
          (p.has(w) ? 0.4 : 0) -
          (n.has(w) ? 0.4 : 0) +
          0.05 * (jitter(w) - 0.5),
      ),
    }));
  const vs = all.map((x) => x.value).sort((a, b) => a - b);
  const at = (q: number) =>
    vs[Math.min(vs.length - 1, Math.max(0, Math.floor(q * (vs.length - 1))))] ?? 0;
  let lo = at(0.01);
  let hi = at(0.99);
  if (hi - lo < 1e-9) hi = lo + 1e-3;
  const picked: Json[] = [];
  for (let k = 0; k < bins; k++) {
    const inBin = all
      .filter(
        (x) =>
          Math.min(Math.max(Math.floor(((x.value - lo) / (hi - lo)) * bins), 0), bins - 1) === k,
      )
      .sort((a, b) => b.e.uses - a.e.uses || (a.w < b.w ? -1 : 1))
      .slice(0, per);
    for (const x of inBin)
      picked.push({
        word: co.surface.get(x.w) ?? x.w,
        value: x.value,
        uses: x.e.uses,
        passages: x.e.pass,
        name: co.names.has(x.w),
        bin: k,
      });
  }
  picked.sort(
    (a, b) =>
      (a['value'] as number) - (b['value'] as number) ||
      ((a['word'] as string) < (b['word'] as string) ? -1 : 1),
  );
  lo = round(lo);
  hi = round(hi);
  return engine.ok({
    db_id: db.id,
    negative: String(neg).trim(),
    positive: String(pos).trim(),
    lo,
    hi,
    bins,
    per_bin: per,
    scope: scopeOf(engine, co, book),
    words: picked,
  });
}
