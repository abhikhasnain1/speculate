// The passage preview (package 2B): invented books cut into passages, with what a source leaves out saved by source.
// It follows engine/wisp_slice/v2/exclusions.py and passages.py: exclusions are text positions (markers, sections,
// single passages), the cleanup step's guesses start left out with a reason, and changing what a source leaves out makes
// the databases built from it "out of date" until their passages are updated (only changed passages are embedded again).
import type { MockEngine, MockResponse } from '../engine';
import type { ExtContext } from './index';
import type {
  Chunking,
  Exclusions,
  PassageCause,
  PassageItem,
  PassageSection,
  SectionChoice,
  TextAnchor,
} from '../../api/types';

// ---------------------------------------------------------------------------------------------------- the book
interface Para {
  text: string;
  base: number;
  section: number;
  skip: { code: string; reason: string } | null;
}
interface Sec {
  index: number;
  label: string;
  start: number;
  end: number;
  words: number;
  paragraphs: number;
  suggestion: { code: string; reason: string } | null;
}
interface Book {
  text: string;
  paras: Para[];
  sections: Sec[];
}

const NOUNS = ['harbour', 'lantern', 'orchard', 'signal', 'ferry', 'archive', 'meadow', 'compass'];
const VERBS = ['crossed', 'followed', 'remembered', 'lit', 'carried', 'circled'];
const PLACES = [
  'the quiet bay',
  'an old garden',
  'the long pier',
  'a window at dusk',
  'the market square',
];

const wordCount = (t: string): number => (t.match(/[\p{L}\p{N}'’-]+/gu) ?? []).length;

function sentence(chapter: number, para: number, k: number): string {
  const n = NOUNS[(chapter * 3 + para + k) % NOUNS.length]!;
  const v = VERBS[(chapter + para * 2 + k) % VERBS.length]!;
  const p = PLACES[(chapter + para + k * 3) % PLACES.length]!;
  return `The ${n} ${v} ${p}, as it did on evening ${chapter}${para}${k}.`;
}

function paragraph(chapter: number, para: number): string {
  const count = 3 + ((chapter + para) % 3);
  return Array.from({ length: count }, (_, k) => sentence(chapter, para, k)).join(' ');
}

const CHAPTERS = ['Chapter one', 'Chapter two', 'Chapter three', 'Chapter four'];

function buildBook(title: string): Book {
  const raw: { label: string; suggestion: Sec['suggestion']; paras: string[] }[] = [];
  raw.push({
    label: 'Copyright',
    suggestion: { code: 'section_front', reason: 'Looks like a copyright page.' },
    paras: [
      `${title}. Copyright held by the invented author. All rights reserved by the publisher.`,
    ],
  });
  CHAPTERS.forEach((label, c) => {
    const paras = Array.from({ length: 7 }, (_, p) => paragraph(c, p));
    paras.splice(2, 0, 'No.');
    if (c === 1) paras.splice(4, 0, 'A short line with nine words in it here.');
    if (c === 2) paras.splice(5, 0, '1904 1905 1906 1907 1908 1909 1910 1911 1912 1913 1914 1915');
    raw.push({ label, suggestion: null, paras });
  });
  raw.push({
    label: 'About the author',
    suggestion: { code: 'section_back', reason: 'Looks like an author page.' },
    paras: [
      'The invented author lives by the water and writes about harbours, lanterns and long evenings.',
    ],
  });
  const paras: Para[] = [];
  const sections: Sec[] = [];
  let cursor = 0;
  const parts: string[] = [];
  raw.forEach((sec, index) => {
    const first = paras.length;
    for (const text of sec.paras) {
      const skip =
        sec.suggestion === null && wordCount(text) < 8
          ? {
              code: 'too_short',
              reason: 'Fewer than 8 words, too short to be a passage on its own.',
            }
          : null;
      paras.push({ text, base: cursor, section: index, skip });
      parts.push(text);
      cursor += text.length + 2;
    }
    const mine = paras.slice(first);
    sections.push({
      index,
      label: sec.label,
      start: mine[0]!.base,
      end: mine[mine.length - 1]!.base + mine[mine.length - 1]!.text.length,
      words: mine.reduce((n, p) => n + wordCount(p.text), 0),
      paragraphs: mine.length,
      suggestion: sec.suggestion,
    });
  });
  return { text: parts.join('\n\n'), paras, sections };
}

// ---------------------------------------------------------------------------------------------------- exclusions
const EMPTY = (): Exclusions => ({
  version: 1,
  start: null,
  end: null,
  sections: [],
  passages: [],
});
const isEmpty = (e: Exclusions): boolean =>
  !e.start && !e.end && e.sections.length === 0 && e.passages.length === 0;

function hash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function fingerprint(e: Exclusions | undefined): string {
  if (!e || isEmpty(e)) return '';
  const edge = (a: TextAnchor | null) => (a ? `${a.start}-${a.end}` : '');
  const list = (l: SectionChoice[]) =>
    l
      .map((x) => `${x.start}-${x.end}${x.include ? '+' : '-'}`)
      .sort()
      .join(',');
  return `${edge(e.start)}|${edge(e.end)}|${list(e.sections)}|${list(e.passages)}`;
}

class Bad extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 422,
  ) {
    super(message);
  }
}

function anchor(
  raw: unknown,
  text: string,
  name: string,
  stale: unknown[],
  kind: string,
): TextAnchor | null {
  if (typeof raw !== 'object' || raw === null)
    throw new Bad('invalid_request', `${name} must be an object with start and end.`);
  const a = raw as Record<string, unknown>;
  const start = a.start;
  const end = a.end;
  if (!Number.isInteger(start) || !Number.isInteger(end))
    throw new Bad('invalid_request', `${name}.start must be a whole number.`);
  const s = start as number;
  const e = end as number;
  if (s < 0 || s > e) throw new Bad('invalid_request', `${name} is not a stretch of text.`);
  if (typeof a.hash === 'string') {
    if (e <= text.length && hash(text.slice(s, e)) === a.hash)
      return { start: s, end: e, hash: a.hash, probe: text.slice(s, s + 60) };
    stale.push({ kind, start: s, end: e, probe: String(a.probe ?? '').slice(0, 80) });
    return null;
  }
  if (e > text.length) throw new Bad('invalid_request', `${name} lies outside the text.`);
  return { start: s, end: e, hash: hash(text.slice(s, e)), probe: text.slice(s, s + 60) };
}

function normalize(raw: unknown, text: string): { clean: Exclusions; stale: unknown[] } {
  if (raw === null || raw === undefined) return { clean: EMPTY(), stale: [] };
  if (typeof raw !== 'object' || Array.isArray(raw))
    throw new Bad('invalid_request', 'exclusions must be an object.');
  const r = raw as Record<string, unknown>;
  const unknownKeys = Object.keys(r).filter(
    (k) => !['version', 'start', 'end', 'sections', 'passages'].includes(k),
  );
  if (unknownKeys.length > 0)
    throw new Bad('invalid_request', 'exclusions has keys that are not known.');
  const stale: unknown[] = [];
  const clean = EMPTY();
  for (const key of ['start', 'end'] as const)
    if (r[key] !== null && r[key] !== undefined) clean[key] = anchor(r[key], text, key, stale, key);
  if (clean.start && clean.end && clean.start.start >= clean.end.end)
    throw new Bad('invalid_request', 'The story cannot end before it starts.');
  for (const key of ['sections', 'passages'] as const) {
    const list = r[key] ?? [];
    if (!Array.isArray(list)) throw new Bad('invalid_request', `${key} must be a list.`);
    const seen = new Set<string>();
    list.forEach((entry, i) => {
      const a = anchor(entry, text, `${key}[${i}]`, stale, key.slice(0, -1));
      const include = (entry as Record<string, unknown>).include ?? false;
      if (typeof include !== 'boolean')
        throw new Bad('invalid_request', `${key}[${i}].include must be true or false.`);
      if (!a || seen.has(`${a.start}-${a.end}`)) return;
      seen.add(`${a.start}-${a.end}`);
      clean[key].push({ ...a, include });
    });
    clean[key].sort((x, y) => x.start - y.start || x.end - y.end);
  }
  return { clean, stale };
}

type Cause = PassageCause;
interface Resolution {
  ranges: [number, number][];
  /** The same without the cleanup step's guesses about single passages (too small to make a section "partly" out). */
  quiet: [number, number][];
  causes: Cause[];
  putBack: Cause[];
  clean: Exclusions;
  stale: unknown[];
}

function resolve(book: Book, raw: unknown): Resolution {
  const { clean, stale } = normalize(raw, book.text);
  const suggestions: Cause[] = [];
  for (const s of book.sections)
    if (s.suggestion)
      suggestions.push({
        kind: 'suggestion',
        reason: s.suggestion.reason,
        start: s.start,
        end: s.end,
        code: s.suggestion.code,
        scope: 'section',
        label: s.label,
      });
  for (const p of book.paras)
    if (p.skip)
      suggestions.push({
        kind: 'suggestion',
        reason: p.skip.reason,
        start: p.base,
        end: p.base + p.text.length,
        code: p.skip.code,
        scope: 'passage',
        label: null,
      });
  const backS = clean.sections.filter((a) => a.include);
  const backP = clean.passages.filter((a) => a.include);
  const active: Cause[] = [];
  const putBack: Cause[] = [];
  for (const c of suggestions) {
    const back = c.scope === 'section' ? backS : backP;
    if (back.some((a) => a.start < c.end && a.end > c.start)) putBack.push(c);
    else active.push(c);
  }
  for (const a of clean.sections)
    if (!a.include) {
      const sec = book.sections.find((s) => s.start === a.start && s.end === a.end);
      active.push({
        kind: 'section',
        reason: 'You left this section out.',
        start: a.start,
        end: a.end,
        code: null,
        scope: null,
        label: sec?.label ?? null,
      });
    }
  for (const a of clean.passages)
    if (!a.include)
      active.push({
        kind: 'passage',
        reason: 'You left this passage out.',
        start: a.start,
        end: a.end,
        code: null,
        scope: null,
        label: null,
      });
  if (clean.start)
    active.push({
      kind: 'start',
      reason: 'Before the story starts.',
      start: 0,
      end: clean.start.start,
      code: null,
      scope: null,
      label: null,
    });
  if (clean.end)
    active.push({
      kind: 'end',
      reason: 'After the story ends.',
      start: clean.end.end,
      end: book.text.length,
      code: null,
      scope: null,
      label: null,
    });
  const merge = (list: Cause[]): [number, number][] => {
    const merged: [number, number][] = [];
    for (const c of [...list]
      .filter((x) => x.end > x.start)
      .sort((x, y) => x.start - y.start || x.end - y.end)) {
      const last = merged[merged.length - 1];
      if (last && c.start <= last[1]) last[1] = Math.max(last[1], c.end);
      else merged.push([c.start, c.end]);
    }
    return merged;
  };
  const quiet = active.filter((c) => !(c.kind === 'suggestion' && c.scope === 'passage'));
  return {
    ranges: merge(active),
    quiet: merge(quiet),
    causes: active.sort((a, b) => a.start - b.start || a.end - b.end),
    putBack,
    clean,
    stale,
  };
}

interface Piece {
  text: string;
  base: number;
  section: number;
}
function pieces(book: Book, res: Resolution): Piece[] {
  const out: Piece[] = [];
  for (const p of book.paras) {
    const a = p.base;
    const b = a + p.text.length;
    const cuts = res.ranges
      .filter(([x, y]) => y > a && x < b)
      .map(([x, y]) => [Math.max(x, a), Math.min(y, b)] as const);
    let cursor = a;
    for (const [x, y] of [...cuts, [b, b] as const]) {
      if (x > cursor) {
        const text = p.text.slice(cursor - a, x - a);
        if (text.trim() !== '') out.push({ text, base: cursor, section: p.section });
      }
      cursor = Math.max(cursor, y);
    }
  }
  return out;
}

/** Sentence spans: each ends at . ! or ? followed by space; the space stays with the sentence before it. */
function sentenceSpans(text: string): [number, number][] {
  const spans: [number, number][] = [];
  const re = /[.!?]+["')\]]*\s+(?=["'([]?[A-Z0-9])/g;
  let cursor = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    spans.push([cursor, m.index + m[0].length]);
    cursor = m.index + m[0].length;
  }
  if (cursor < text.length) spans.push([cursor, text.length]);
  return spans.length > 0 ? spans : [[0, text.length]];
}

interface Draft {
  text: string;
  start: number;
  end: number;
  section: number;
}
function cut(book: Book, res: Resolution, chunking: Chunking): Draft[] {
  const out: Draft[] = [];
  for (const p of pieces(book, res)) {
    if (chunking.mode === 'paragraph') {
      out.push({ text: p.text, start: p.base, end: p.base + p.text.length, section: p.section });
      continue;
    }
    const spans = sentenceSpans(p.text);
    for (let i = 0; i < spans.length; i += chunking.size) {
      const a = i === 0 ? 0 : spans[i]![0];
      const last = Math.min(i + chunking.size, spans.length);
      const b = last === spans.length ? p.text.length : spans[last]![0];
      out.push({
        text: p.text.slice(a, b),
        start: p.base + a,
        end: p.base + b,
        section: p.section,
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------- the preview
const EXCERPT = 160;
const excerpt = (t: string): string => {
  const flat = t.split(/\s+/).filter(Boolean).join(' ');
  return flat.length <= EXCERPT ? flat : `${flat.slice(0, EXCERPT - 1)}…`;
};

function notes(
  text: string,
  words: number,
): { flags: ('short' | 'odd' | 'split')[]; notes: string[] } {
  const flags: ('short' | 'odd' | 'split')[] = [];
  const out: string[] = [];
  if (words < 12) {
    flags.push('short');
    out.push(`Very short: ${words} ${words === 1 ? 'word' : 'words'}.`);
  }
  const letters = [...text].filter((c) => /\p{L}/u.test(c)).length;
  if (text.length >= 20 && letters / text.length < 0.55) {
    flags.push('odd');
    out.push('Mostly numbers or symbols, not sentences.');
  }
  return { flags, notes: out };
}

interface PassageState {
  saved: Record<string, Exclusions>;
  /** What each database's passages of a source were cut with: `${dbId}:${sourceId}` -> exclusions. */
  made: Record<string, Exclusions>;
  books: Record<string, Book>;
}
function state(engine: MockEngine): PassageState {
  const bag = engine.ext as Record<string, PassageState | undefined>;
  return (bag['passages'] ??= { saved: {}, made: {}, books: {} });
}
function bookOf(engine: MockEngine, sourceId: string): Book | null {
  const s = engine.sources.find((x) => x.id === sourceId);
  if (!s) return null;
  const st = state(engine);
  return (st.books[sourceId] ??= buildBook(s.title));
}

export function hasSavedExclusions(engine: MockEngine, sourceId: string): boolean {
  const e = state(engine).saved[sourceId];
  return e !== undefined && !isEmpty(e);
}
export function passagesOutOfDate(
  engine: MockEngine,
  dbId: string,
  sourceIds: readonly string[],
): number {
  const st = state(engine);
  return sourceIds.filter(
    (id) => fingerprint(st.saved[id]) !== fingerprint(st.made[`${dbId}:${id}`]),
  ).length;
}
export function markPassagesCurrent(
  engine: MockEngine,
  dbId: string,
  sourceIds: readonly string[],
): void {
  const st = state(engine);
  for (const id of sourceIds) st.made[`${dbId}:${id}`] = structuredClone(st.saved[id] ?? EMPTY());
}

function preview(
  engine: MockEngine,
  sourceId: string,
  body: Record<string, unknown>,
): MockResponse {
  const book = bookOf(engine, sourceId);
  if (!book) return engine.nf('source', sourceId);
  const src = engine.sources.find((x) => x.id === sourceId)!;
  const st = state(engine);
  const chunking = (body.chunking as Chunking | undefined) ?? { mode: 'paragraph' };
  if (
    chunking.mode !== 'paragraph' &&
    !(
      chunking.mode === 'sentences' &&
      Number.isInteger(chunking.size) &&
      chunking.size >= 1 &&
      chunking.size <= 50
    )
  )
    return engine.err(
      'invalid_request',
      'chunking must be {"mode":"paragraph"} or {"mode":"sentences","size":N} with 1 ≤ N ≤ 50.',
      422,
    );
  const draft = 'exclusions' in body ? body.exclusions : (st.saved[sourceId] ?? EMPTY());
  let res: Resolution;
  try {
    res = resolve(book, draft);
  } catch (e) {
    if (e instanceof Bad) return engine.err(e.code, e.message, e.status);
    throw e;
  }
  const drafts = cut(book, res, chunking);
  if (drafts.length === 0)
    return engine.err('nothing_left', 'Everything would be left out. Keep some of the text.', 409);
  const events: { at: number; rank: number; item: PassageItem }[] = [];
  const perSection = new Map<number, number>();
  drafts.forEach((d, i) => {
    const words = wordCount(d.text);
    perSection.set(d.section, (perSection.get(d.section) ?? 0) + 1);
    const n = notes(d.text, words);
    events.push({
      at: d.start,
      rank: 1,
      item: {
        kind: 'passage',
        n: i + 1,
        start: d.start,
        end: d.end,
        words,
        text: d.text,
        section: d.section,
        flags: n.flags,
        notes: n.notes,
        split: false,
      },
    });
  });
  let leftWords = 0;
  for (const [a, b] of res.ranges) {
    const piece = book.text.slice(a, b);
    if (piece.trim() === '') continue;
    const words = wordCount(piece);
    leftWords += words;
    events.push({
      at: a,
      rank: 0,
      item: {
        kind: 'gap',
        start: a,
        end: b,
        words,
        excerpt: excerpt(piece),
        causes: res.causes.filter((c) => c.start < b && c.end > a),
      },
    });
  }
  events.sort((x, y) => x.at - y.at || x.rank - y.rank);
  const items = events.map((e) => e.item);
  const putBack = new Set(
    res.putBack.filter((c) => c.scope === 'section').map((c) => `${c.start}-${c.end}`),
  );
  const outline: PassageSection[] = book.sections.map((s) => {
    const covered = res.quiet.reduce(
      (n, [a, b]) => n + Math.max(0, Math.min(b, s.end) - Math.max(a, s.start)),
      0,
    );
    const length = Math.max(1, s.end - s.start);
    return {
      index: s.index,
      label: s.label,
      kind: 'chapter',
      start: s.start,
      end: s.end,
      words: s.words,
      paragraphs: s.paragraphs,
      passages: perSection.get(s.index) ?? 0,
      state: covered >= length * 0.999 ? 'out' : covered > 0 ? 'partly' : 'in',
      suggested: s.suggestion ? { code: s.suggestion.code, reason: s.suggestion.reason } : null,
      put_back: putBack.has(`${s.start}-${s.end}`),
    };
  });
  const marker = (a: TextAnchor | null, edge: 'start' | 'end') =>
    a
      ? {
          offset: edge === 'start' ? a.start : a.end,
          excerpt: excerpt(book.text.slice(a.start, a.end)),
        }
      : null;
  const flagged = items.filter((i) => i.kind === 'passage' && i.flags.length > 0).length;
  return engine.ok({
    source_id: sourceId,
    title: src.title,
    format: src.format === 'markdown' ? 'md' : src.format,
    chunking,
    total_words: book.sections.reduce((n, s) => n + s.words, 0),
    passage_count: drafts.length,
    passage_words: drafts.reduce((n, d) => n + wordCount(d.text), 0),
    left_out_words: leftWords,
    flagged,
    items,
    truncated: false,
    outline,
    markers: { start: marker(res.clean.start, 'start'), end: marker(res.clean.end, 'end') },
    exclusions: res.clean,
    stale: res.stale,
    changed: fingerprint(res.clean) !== fingerprint(st.saved[sourceId]),
    text_length: book.text.length,
  });
}

function savedAnswer(
  engine: MockEngine,
  sourceId: string,
  exclusions: Exclusions,
  stale: unknown[],
): MockResponse {
  const st = state(engine);
  const fp = fingerprint(exclusions);
  const dbs = engine.databases
    .filter((d) => d.embedded_ids.includes(sourceId))
    .filter((d) => fingerprint(st.made[`${d.id}:${sourceId}`]) !== fp)
    .map((d) => ({ id: d.id, title: d.title }));
  return engine.ok({
    source_id: sourceId,
    exclusions,
    stale,
    has_exclusions: fp !== '',
    databases: dbs,
  });
}

function changesFor(engine: MockEngine, dbId: string) {
  const db = engine.databases.find((d) => d.id === dbId);
  if (!db) return null;
  const st = state(engine);
  const sources = [];
  for (const id of db.embedded_ids) {
    const nowExcl = st.saved[id] ?? EMPTY();
    const then = st.made[`${dbId}:${id}`] ?? EMPTY();
    if (fingerprint(nowExcl) === fingerprint(then)) continue;
    const book = bookOf(engine, id);
    const src = engine.sources.find((x) => x.id === id);
    if (!book || !src) continue;
    const a = cut(book, resolve(book, then), db.chunking).map((d) => d.text);
    const b = cut(book, resolve(book, nowExcl), db.chunking).map((d) => d.text);
    const pool = new Map<string, number>();
    for (const t of a) pool.set(t, (pool.get(t) ?? 0) + 1);
    let kept = 0;
    for (const t of b) {
      const n = pool.get(t) ?? 0;
      if (n > 0) {
        kept++;
        pool.set(t, n - 1);
      }
    }
    sources.push({
      source_id: id,
      title: src.title,
      kept,
      added: b.length - kept,
      removed: a.length - kept,
      blocked_by_groups: [] as string[],
      error: null,
    });
  }
  return { db_id: dbId, up_to_date: sources.length === 0, sources };
}

/** The estimate, once a source leaves text out: the usual invented 40 passages less what is left out. */
function estimate(engine: MockEngine, body: Record<string, unknown>): MockResponse | null {
  const ids = Array.isArray(body.source_ids) ? body.source_ids.map(String) : [];
  const st = state(engine);
  if (!ids.some((id) => st.saved[id] && !isEmpty(st.saved[id]!))) return null;
  const chunking = (body.chunking as Chunking | undefined) ?? { mode: 'paragraph' };
  const options = engine.buildOptions(body.options);
  if ('error' in options) return options.error;
  const rows = ids.map((id) => {
    const book = bookOf(engine, id);
    const saved = st.saved[id];
    if (!book || !saved || isEmpty(saved)) return { id, words: 3200, passages: 40, skipped: 3 };
    const base = cut(book, resolve(book, null), chunking);
    const now = cut(book, resolve(book, saved), chunking);
    const words = (l: Draft[]) => l.reduce((n, d) => n + wordCount(d.text), 0);
    return {
      id,
      words: Math.max(1, 3200 - (words(base) - words(now))),
      passages: Math.max(1, 40 - (base.length - now.length)),
      skipped: 3 + (base.length - now.length),
    };
  });
  const passages = rows.reduce((n, r) => n + r.passages, 0);
  return engine.ok({
    sources: rows,
    words: rows.reduce((n, r) => n + r.words, 0),
    passages,
    skipped: rows.reduce((n, r) => n + r.skipped, 0),
    exact: chunking.mode !== 'sentences',
    ...engine.estimateCost(body.model, passages, options.ok),
  });
}

export function handle(engine: MockEngine, ctx: ExtContext): MockResponse | null {
  const { seg, method, body } = ctx;
  if (seg[0] === 'sources' && seg.length === 2 && seg[1] === 'estimate' && method === 'POST')
    return estimate(engine, body);
  if (
    seg[0] === 'sources' &&
    seg.length === 4 &&
    seg[2] === 'passages' &&
    seg[3] === 'preview' &&
    method === 'POST'
  )
    return preview(engine, seg[1]!, body);
  if (seg[0] === 'sources' && seg.length === 3 && seg[2] === 'exclusions') {
    const id = seg[1]!;
    const book = bookOf(engine, id);
    if (!book) return engine.nf('source', id);
    const st = state(engine);
    if (method === 'GET') return savedAnswer(engine, id, st.saved[id] ?? EMPTY(), []);
    if (method === 'PUT') {
      if (Object.keys(body).some((k) => k !== 'exclusions'))
        return engine.err('invalid_request', 'Only exclusions can be saved.', 422);
      try {
        const { clean, stale } = normalize(body.exclusions, book.text);
        const res = resolve(book, clean);
        if (cut(book, res, { mode: 'paragraph' }).length === 0)
          return engine.err(
            'nothing_left',
            'Everything would be left out. Keep some of the text.',
            409,
          );
        if (isEmpty(clean)) delete st.saved[id];
        else st.saved[id] = clean;
        return savedAnswer(engine, id, clean, stale);
      } catch (e) {
        if (e instanceof Bad) return engine.err(e.code, e.message, e.status);
        throw e;
      }
    }
  }
  if (
    seg[0] === 'databases' &&
    seg.length === 3 &&
    seg[2] === 'passage-changes' &&
    method === 'GET'
  ) {
    const out = changesFor(engine, seg[1]!);
    return out ? engine.ok(out) : engine.nf('database', seg[1]);
  }
  if (
    seg[0] === 'databases' &&
    seg.length === 3 &&
    seg[2] === 'refresh-passages' &&
    method === 'POST'
  ) {
    const dbId = seg[1]!;
    const changes = changesFor(engine, dbId);
    if (!changes) return engine.nf('database', dbId);
    const wanted = body.source_ids;
    const todo = changes.sources.filter(
      (c) => !Array.isArray(wanted) || wanted.includes(c.source_id),
    );
    if (todo.length === 0)
      return engine.err(
        'passages_up_to_date',
        'This database already matches what the sources leave out.',
        409,
      );
    if (engine.busy(dbId) !== '')
      return engine.err('database_busy', 'This database is still embedding.', 409, {
        job_id: engine.busy(dbId),
      });
    return engine.startJob(
      'embed_changes',
      dbId,
      todo.map((c) => c.source_id),
      true,
    );
  }
  return null;
}
