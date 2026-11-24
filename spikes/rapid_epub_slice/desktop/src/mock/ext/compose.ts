// Mock behaviour for the Compose format layer (S2.2) and POS overrides (S2.5): POST /v2/variants/:id/format,
// POST /v2/variants/:id/revert, PUT /v2/variants/:id/pos-overrides, plus run remapping on swap, edit and undo, and the
// `format` / `pos_overrides` / token fields on every variant response. Mirrors engine/wisp_slice/v2/formatting.py.
// State lives in engine.ext.compose. The core mock does the text work; this module wraps it.
import type { MockEngine, MockResponse } from '../engine';
import { LEXICON_POS } from '../engine';
import type { ExtContext } from './index';

type Run = { start: number; end: number } & Record<string, unknown>;
interface Override {
  start: number;
  end: number;
  pos: string;
}
interface Snapshot {
  block: Record<string, unknown>;
  runs: Run[];
  overrides: Override[];
  text?: string;
  marks?: unknown[];
  breaks?: number[];
}
interface VariantFormat {
  block: Record<string, unknown>;
  runs: Run[];
  overrides: Override[];
}
interface State {
  formats: Map<string, VariantFormat>;
  /** change id -> what to restore when that change is undone */
  snaps: Map<string, Snapshot>;
  /** variant id -> revision -> the variant response as it was right after that revision */
  history: Map<string, Map<number, Record<string, unknown>>>;
  busy: boolean;
  /** variant id -> the changes undone since the last new change (newest last), with the variant as it was before each undo */
  redo: Map<string, { targetId: string; post: Snapshot }[]>;
}

const DEFAULT_BLOCK = {
  font: 'serif',
  size: 18,
  leading: 1.5,
  tracking: 0,
  align: 'left',
  color: '#1C1A17',
  effects: {},
};
const DEFAULT_RUN = {
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  color: null,
  highlight: null,
  case: null,
  size_step: 0,
  font: null,
};
const RUN_ATTRS = Object.keys(DEFAULT_RUN);
const BOOLS = ['bold', 'italic', 'underline', 'strike'];
const FONTS = ['serif', 'sans', 'display', 'mono'];
const ALIGNS = ['left', 'center', 'right', 'justify'];
const POS = [
  'ADJ',
  'ADP',
  'ADV',
  'AUX',
  'CCONJ',
  'DET',
  'INTJ',
  'NOUN',
  'NUM',
  'PART',
  'PRON',
  'PROPN',
  'SCONJ',
  'VERB',
];
const OWN_KINDS = new Set(['format', 'pos_override', 'revert_all']);

function state(engine: Engine): State {
  const ext = engine.ext as Record<string, unknown>;
  if (!ext.compose)
    ext.compose = {
      formats: new Map(),
      snaps: new Map(),
      history: new Map(),
      redo: new Map(),
      busy: false,
    } satisfies State;
  return ext.compose as State;
}
function formatOf(st: State, id: string): VariantFormat {
  let f = st.formats.get(id);
  if (!f) {
    f = { block: {}, runs: [], overrides: [] };
    st.formats.set(id, f);
  }
  return f;
}
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const attrsOf = (r: Run): Record<string, unknown> => {
  const { start: _s, end: _e, ...rest } = r;
  void _s;
  void _e;
  return rest;
};
const sameAttrs = (a: Run, b: Run) => JSON.stringify(attrsOf(a)) === JSON.stringify(attrsOf(b));

// ---- run algebra (ported from formatting.py) -------------------------------------------------------------------
function normalise(runs: Run[]): Run[] {
  const out: Run[] = [];
  for (const run of [...runs].sort((a, b) => a.start - b.start || a.end - b.end)) {
    if (run.end <= run.start || Object.keys(attrsOf(run)).length === 0) continue;
    const last = out[out.length - 1];
    if (last && last.end === run.start && sameAttrs(last, run)) last.end = run.end;
    else out.push({ ...run });
  }
  return out;
}
function cut(runs: Run[], a: number, b: number): Run[] {
  const out: Run[] = [];
  for (const r of runs) {
    if (r.end <= a || r.start >= b) out.push(r);
    else {
      if (r.start < a) out.push({ ...r, end: a });
      if (r.end > b) out.push({ ...r, start: b });
    }
  }
  return out;
}
function setAttrs(runs: Run[], a: number, b: number, attrs: Record<string, unknown>): Run[] {
  const pieces: Run[] = [];
  let cursor = a;
  for (const r of runs.filter((x) => x.start < b && x.end > a).sort((x, y) => x.start - y.start)) {
    const s = Math.max(r.start, a);
    const e = Math.min(r.end, b);
    if (s > cursor) pieces.push({ start: cursor, end: s, ...attrs });
    pieces.push({ start: s, end: e, ...attrsOf(r), ...attrs });
    cursor = e;
  }
  if (cursor < b) pieces.push({ start: cursor, end: b, ...attrs });
  return normalise([...cut(runs, a, b), ...pieces]);
}
function clearAttrs(runs: Run[], a: number, b: number, names: string[] | null): Run[] {
  if (names === null) return normalise(cut(runs, a, b));
  const inside: Run[] = [];
  for (const r of runs) {
    if (r.start < b && r.end > a) {
      const kept = Object.fromEntries(
        Object.entries(attrsOf(r)).filter(([k]) => !names.includes(k)),
      );
      inside.push({ start: Math.max(r.start, a), end: Math.min(r.end, b), ...kept });
    }
  }
  return normalise([...cut(runs, a, b), ...inside]);
}
export function remapRuns(runs: Run[], cs: number, ce: number, newLen: number): Run[] {
  const delta = newLen - (ce - cs);
  const out: Run[] = [];
  for (const r of runs) {
    const { start: s, end: e } = r;
    if (cs === ce) {
      if (e <= cs) out.push(r);
      else if (s >= cs) out.push({ ...r, start: s + delta, end: e + delta });
      else out.push({ ...r, end: e + delta });
      continue;
    }
    if (e <= cs) out.push(r);
    else if (s >= ce) out.push({ ...r, start: s + delta, end: e + delta });
    else if (s <= cs && e >= ce) out.push({ ...r, end: e + delta });
    else {
      if (s < cs) out.push({ ...r, end: cs });
      if (e > ce) out.push({ ...r, start: cs + newLen, end: e + delta });
    }
  }
  return normalise(out);
}
function remapOverrides(list: Override[], cs: number, ce: number, newLen: number): Override[] {
  const delta = newLen - (ce - cs);
  const out: Override[] = [];
  for (const o of list) {
    if (o.end <= cs) out.push(o);
    else if (o.start >= ce) out.push({ ...o, start: o.start + delta, end: o.end + delta });
  }
  return out;
}

// ---- validation ---------------------------------------------------------------------------------------------------
class Bad extends Error {}
function inRange(v: unknown, lo: number, hi: number, field: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi)
    throw new Bad(`${field} must be a number from ${lo} to ${hi}.`);
  return v;
}
function colour(v: unknown, field: string): unknown {
  if (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)) return v.toUpperCase();
  if (v && typeof v === 'object' && 'ink' in v) return v;
  throw new Bad(`${field} must be #RRGGBB or {ink, tint}.`);
}
const PAPER_SIZES = ['a3', 'a4', 'a5', 'a6', 'b5', 'letter', 'legal', 'tabloid'];
function cleanPaper(v: unknown): Record<string, unknown> {
  const p = v as { size?: unknown; orientation?: unknown } | null;
  if (
    !p ||
    typeof p !== 'object' ||
    Array.isArray(p) ||
    Object.keys(p).some((k) => k !== 'size' && k !== 'orientation')
  )
    throw new Bad('block.paper must be {size, orientation?}.');
  if (typeof p.size !== 'string' || !PAPER_SIZES.includes(p.size))
    throw new Bad(`block.paper.size must be one of ${PAPER_SIZES.join(', ')}.`);
  const orientation = p.orientation ?? 'portrait';
  if (orientation !== 'portrait' && orientation !== 'landscape')
    throw new Bad('block.paper.orientation must be portrait or landscape.');
  return { size: p.size, orientation };
}
function cleanBlock(patch: unknown): Record<string, unknown> {
  if (!patch || typeof patch !== 'object') throw new Bad('block must be an object.');
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (!['font', 'size', 'leading', 'tracking', 'align', 'color', 'effects', 'paper'].includes(k))
      throw new Bad(`block has an unsupported key: ${k}.`);
    if (v === null) out[k] = null;
    else if (k === 'font') {
      if (!FONTS.includes(String(v))) throw new Bad('block.font is not a known font.');
      out[k] = v;
    } else if (k === 'size') out[k] = inRange(v, 4, 400, 'block.size');
    else if (k === 'leading') out[k] = inRange(v, 0.8, 4, 'block.leading');
    else if (k === 'tracking') out[k] = inRange(v, -0.2, 2, 'block.tracking');
    else if (k === 'align') {
      if (!ALIGNS.includes(String(v))) throw new Bad('block.align is not a known alignment.');
      out[k] = v;
    } else if (k === 'color') out[k] = colour(v, 'block.color');
    else if (k === 'paper') out[k] = cleanPaper(v);
    else {
      if (!v || typeof v !== 'object') throw new Bad('block.effects must be an object.');
      out[k] = v;
    }
  }
  return out;
}
function cleanAttrs(raw: Record<string, unknown>): {
  set: Record<string, unknown>;
  remove: string[];
} {
  const set: Record<string, unknown> = {};
  const remove: string[] = [];
  for (const [k, v] of Object.entries(raw)) {
    if (!RUN_ATTRS.includes(k)) throw new Bad(`run has an unsupported attribute: ${k}.`);
    const off = v === null || v === false || (k === 'size_step' && v === 0);
    if (off) remove.push(k);
    else if (BOOLS.includes(k)) {
      if (v !== true) throw new Bad(`${k} must be true or false.`);
      set[k] = true;
    } else if (k === 'color' || k === 'highlight') set[k] = colour(v, k);
    else if (k === 'case') {
      if (v !== 'upper' && v !== 'lower') throw new Bad('case must be upper, lower or null.');
      set[k] = v;
    } else if (k === 'size_step') {
      if (!Number.isInteger(v) || (v as number) < -3 || (v as number) > 6)
        throw new Bad('size_step must be an integer from -3 to 6.');
      set[k] = v;
    } else if (k === 'font') {
      if (!FONTS.includes(String(v))) throw new Bad('font is not a known font.');
      set[k] = v;
    }
  }
  return { set, remove };
}
function span(item: unknown, length: number, where: string): [number, number] {
  const it = item as { start?: unknown; end?: unknown } | null;
  const s = it?.start;
  const e = it?.end;
  if (
    !Number.isInteger(s) ||
    !Number.isInteger(e) ||
    (s as number) < 0 ||
    (s as number) >= (e as number) ||
    (e as number) > length
  )
    throw new Bad(`${where} start/end must be integers with 0 <= start < end <= ${length}.`);
  return [s as number, e as number];
}

function publicFormat(f: VariantFormat) {
  const block: Record<string, unknown> = { ...DEFAULT_BLOCK };
  for (const [k, v] of Object.entries(f.block)) if (v !== null && v !== undefined) block[k] = v;
  return {
    block,
    runs: f.runs.map((r) => ({ ...DEFAULT_RUN, ...r })),
  };
}

// ---- response decoration ---------------------------------------------------------------------------------------------
function decorateTokens(tokens: unknown, f: VariantFormat): unknown {
  if (!Array.isArray(tokens) || f.overrides.length === 0) return tokens;
  return tokens.map((t: { char_start: number; is_word: boolean; pos: string | null }) => {
    const o = f.overrides.find((x) => x.start === t.char_start);
    return o && t.is_word ? { ...t, pos: o.pos, pos_override: true, auto_pos: t.pos } : t;
  });
}
function decorate(res: MockResponse, st: State, variantId: string): MockResponse {
  const body = res.body as Record<string, unknown> | undefined;
  if (res.status >= 400 || !body) return res;
  const f = formatOf(st, variantId);
  const out: Record<string, unknown> = { ...body };
  const v = body.variant as Record<string, unknown> | undefined;
  if (v) {
    out.variant = {
      ...v,
      format: publicFormat(f),
      pos_overrides: f.overrides.map((o) => ({
        token_start: o.start,
        token_end: o.end,
        pos: o.pos,
      })),
      can_redo: (st.redo.get(variantId)?.length ?? 0) > 0,
      ...(v.tokens ? { tokens: decorateTokens(v.tokens, f) } : {}),
    };
  }
  if (Array.isArray(body.tokens)) out.tokens = decorateTokens(body.tokens, f);
  return { ...res, body: out };
}

function currentView(engine: Engine, st: State, id: string): Record<string, unknown> {
  const res = decorate(
    engine.ok({ variant: engine.variantView(engine.variantStore.get(id)!, false) }),
    st,
    id,
  );
  return clone((res.body as { variant: Record<string, unknown> }).variant);
}
function remember(engine: Engine, st: State, id: string): void {
  const v = engine.variantStore.get(id) as unknown as { revision: number };
  let h = st.history.get(id);
  if (!h) st.history.set(id, (h = new Map()));
  if (!h.has(v.revision)) h.set(v.revision, currentView(engine, st, id));
}
/** GET /v2/variants/:id?revision=N: the variant as it was right after revision N (null: N is the current one). */
function revisionView(engine: Engine, st: State, v: MockVariant, raw: string): MockResponse | null {
  if (!/^\d+$/.test(raw))
    return engine.err('invalid_request', 'revision must be a non-negative integer.', 422, {
      field: 'revision',
    });
  const n = Number(raw);
  const current = (v as unknown as { revision: number }).revision;
  if (n === current) return null;
  const snap = n < current ? st.history.get(v.id)?.get(n) : undefined;
  if (!snap)
    return engine.err('revision_not_found', `This variant has no revision ${n}.`, 404, {
      revision: n,
      current_revision: current,
    });
  // text, breaks, pages, marks, format, overrides and tokens are as of N; name, group, themes, change count are current
  const asOf = clone(snap);
  const out: Record<string, unknown> = currentView(engine, st, v.id);
  for (const k of [
    'current_text',
    'page_breaks',
    'pages',
    'marks',
    'can_undo',
    'format',
    'pos_overrides',
    'revision',
  ])
    out[k] = asOf[k];
  out.tokens = decorateTokens(engine.tokens(String(asOf.current_text)), {
    block: {},
    runs: [],
    overrides: [],
  });
  return engine.ok({ variant: out });
}

interface Engine {
  ext: Record<string, unknown>;
  ok(body: unknown, status?: number): MockResponse;
  err(code: string, message: string, status?: number, details?: unknown): MockResponse;
  variantStore: Map<string, Record<string, unknown>>;
  texts: { id: string; original_text: string; page_breaks: number[] }[];
  checkRevision(v: unknown, body: Record<string, unknown>): MockResponse | null;
  record(v: unknown, change: Record<string, unknown>): Record<string, unknown> & { id: string };
  variantView(v: unknown, withTokens: boolean): Record<string, unknown>;
  route(method: string, path: string, body: Record<string, unknown>): MockResponse;
  tokens(
    text: string,
  ): { char_start: number; char_end: number; is_word: boolean; pos: string | null }[];
}

interface MockVariant {
  id: string;
  text_id: string;
  current_text: string;
  page_breaks: number[];
  marks: { start: number; end: number }[];
  changes: { id: string; kind: string; undoes: string | null; before: string; after: string }[];
}

function changed(engine: Engine, v: MockVariant, change: unknown): MockResponse {
  return engine.ok({
    variant: engine.variantView(v, false),
    revision: (v as unknown as { revision: number }).revision,
    change,
  });
}

export function handle(engineIn: MockEngine, ctx: ExtContext): MockResponse | null {
  if (ctx.seg[0] !== 'variants' || !ctx.seg[1]) return null;
  const engine = engineIn as unknown as Engine;
  const st = state(engine);
  if (st.busy) return null;
  const v = engine.variantStore.get(ctx.seg[1]) as unknown as MockVariant | undefined;
  if (!v) return null;
  const f = formatOf(st, v.id);
  const sub = ctx.seg[2];
  const body = ctx.body;
  const wrap = (res: MockResponse) => decorate(res, st, v.id);

  try {
    // Every write moves the revision on: keep the state it leaves behind, so GET ?revision=N can replay it.
    if (ctx.method !== 'GET' && ctx.method !== 'DELETE') remember(engine, st, v.id);
    // Any new change ends the redo line; an undo or a redo keeps it.
    if (ctx.method === 'POST' && sub !== 'undo' && sub !== 'redo' && sub !== undefined)
      st.redo.delete(v.id);
    const takeSnap = (): Snapshot => ({
      block: clone(f.block),
      runs: clone(f.runs),
      overrides: clone(f.overrides),
      text: v.current_text,
      marks: clone(v.marks) as unknown[],
      breaks: [...v.page_breaks],
    });
    let afterCoreUndo: ((res: MockResponse) => MockResponse) | null = null;
    if (sub === 'redo' && ctx.method === 'POST') {
      if ('expected_revision' in body) {
        const stale = engine.checkRevision(v, body);
        if (stale) return stale;
      }
      const line = st.redo.get(v.id) ?? [];
      const top = line.pop();
      const target = top ? v.changes.find((c) => c.id === top.targetId) : undefined;
      if (!top || !target) return engine.err('nothing_to_redo', 'There is nothing to redo.', 409);
      f.block = clone(top.post.block);
      f.runs = clone(top.post.runs);
      f.overrides = clone(top.post.overrides);
      v.current_text = top.post.text ?? v.current_text;
      v.marks = (top.post.marks ?? v.marks) as MockVariant['marks'];
      v.page_breaks = top.post.breaks ?? v.page_breaks;
      const t = target as unknown as { char_start?: number | null; char_end?: number | null };
      const change = engine.record(v, {
        kind: 'redo',
        before: target.before,
        after: target.after,
        undoes: target.id,
        ...(typeof t.char_start === 'number' ? { char_start: t.char_start } : {}),
        ...(typeof t.char_end === 'number' ? { char_end: t.char_end } : {}),
      });
      return wrap(changed(engine, v, change));
    }
    if (sub === undefined && ctx.method === 'GET' && 'revision' in ctx.query) {
      const old = revisionView(engine, st, v, ctx.query.revision ?? '');
      if (old) return old;
    }
    if (sub === 'format' && ctx.method === 'POST') {
      for (const k of Object.keys(body))
        if (!['expected_revision', 'revision', 'block', 'runs_set', 'runs_clear'].includes(k))
          throw new Bad(`Unknown field: ${k}.`);
      const b =
        'revision' in body && !('expected_revision' in body)
          ? { ...body, expected_revision: body.revision }
          : body;
      const stale = engine.checkRevision(v, b);
      if (stale) return stale;
      if (!['block', 'runs_set', 'runs_clear'].some((k) => k in b))
        throw new Bad('Send block, runs_set or runs_clear.');
      const before = clone(f);
      const block = { ...f.block };
      if ('block' in b) {
        for (const [k, val] of Object.entries(cleanBlock(b.block))) {
          if (val === null) delete block[k];
          else if (k === 'effects') {
            const merged = { ...((block.effects as object) ?? {}), ...(val as object) } as Record<
              string,
              unknown
            >;
            block.effects = Object.fromEntries(
              Object.entries(merged).filter(([, x]) => x !== null),
            );
          } else block[k] = val;
        }
      }
      let runs = clone(f.runs);
      const len = v.current_text.length;
      for (const [field, op] of [
        ['runs_set', 'set'],
        ['runs_clear', 'clear'],
      ] as const) {
        const items = b[field];
        if (items === undefined) continue;
        if (!Array.isArray(items) || items.length > 500)
          throw new Bad(`${field} must be a list of up to 500 items.`);
        items.forEach((item: Record<string, unknown>, n) => {
          const [s, e] = span(item, len, `${field}[${n}]`);
          if (op === 'set') {
            const raw = Object.fromEntries(
              Object.entries(item).filter(([k]) => k !== 'start' && k !== 'end'),
            );
            if (Object.keys(raw).length === 0) throw new Bad(`${field}[${n}] sets no attribute.`);
            const { set, remove } = cleanAttrs(raw);
            if (remove.length) runs = clearAttrs(runs, s, e, remove);
            if (Object.keys(set).length) runs = setAttrs(runs, s, e, set);
          } else {
            const names = item.attrs;
            if (
              names !== undefined &&
              (!Array.isArray(names) || names.some((x) => !RUN_ATTRS.includes(String(x))))
            )
              throw new Bad(`${field}[${n}].attrs must be a list of run attributes.`);
            runs = clearAttrs(runs, s, e, (names as string[] | undefined) ?? null);
          }
        });
      }
      if (
        JSON.stringify({ block, runs }) ===
        JSON.stringify({ block: before.block, runs: before.runs })
      )
        return engine.err('no_change', 'That formatting is already applied.', 422);
      f.block = block;
      f.runs = runs;
      const change = engine.record(v, {
        kind: 'format',
        before: JSON.stringify(before.runs),
        after: JSON.stringify(runs),
      });
      st.snaps.set(change.id, {
        block: before.block,
        runs: before.runs,
        overrides: before.overrides,
      });
      return wrap(changed(engine, v, change));
    }

    if (sub === 'revert' && ctx.method === 'POST') {
      const b = 'revision' in body ? { expected_revision: body.revision } : body;
      const stale = engine.checkRevision(v, b);
      if (stale) return stale;
      const text = engine.texts.find((t) => t.id === v.text_id);
      const baseText = text?.original_text ?? v.current_text;
      const baseBreaks = text?.page_breaks ?? [];
      const unchanged =
        v.current_text === baseText &&
        JSON.stringify(v.page_breaks) === JSON.stringify(baseBreaks) &&
        f.overrides.length === 0 &&
        f.runs.length === 0 &&
        Object.keys(f.block).length === 0;
      if (unchanged)
        return engine.err('no_change', 'This variant is already identical to its original.', 422);
      const snap: Snapshot = {
        block: clone(f.block),
        runs: clone(f.runs),
        overrides: clone(f.overrides),
        text: v.current_text,
        marks: clone(v.marks),
        breaks: [...v.page_breaks],
      };
      const change = engine.record(v, {
        kind: 'revert_all',
        char_start: 0,
        char_end: v.current_text.length,
        before: v.current_text,
        after: baseText,
      });
      st.snaps.set(change.id, snap);
      v.current_text = baseText;
      v.page_breaks = [...baseBreaks];
      v.marks = [];
      f.block = {};
      f.runs = [];
      f.overrides = [];
      return wrap(changed(engine, v, change));
    }

    if (sub === 'pos-overrides' && ctx.method === 'PUT') {
      const tokenStart = body.token_start;
      const pos = body.pos ?? null;
      if (!Number.isInteger(tokenStart) || (tokenStart as number) < 0)
        throw new Bad('token_start must be a non-negative integer.');
      if (pos !== null && !POS.includes(String(pos)))
        throw new Bad('pos must be null or a coarse part of speech.');
      if ('expected_revision' in body) {
        const stale = engine.checkRevision(v, body);
        if (stale) return stale;
      }
      const tok = engine.tokens(v.current_text).find((t) => t.char_start === tokenStart);
      if (!tok || !tok.is_word)
        return engine.err('not_a_word', 'token_start is not the start of a word.', 422);
      if (v.marks.some((m) => m.start < tok.char_end && m.end > tok.char_start))
        return engine.err(
          'span_overlaps_change',
          'A word that was already swapped keeps the part of speech it was swapped as.',
          422,
        );
      const prev = f.overrides.find((o) => o.start === tok.char_start)?.pos;
      const effective = pos !== null && pos !== tok.pos ? String(pos) : null;
      if ((prev ?? null) === effective)
        return engine.err('no_change', 'That word already has this part of speech.', 422);
      const before = clone(f.overrides);
      f.overrides = f.overrides.filter((o) => o.start !== tok.char_start);
      if (effective) f.overrides.push({ start: tok.char_start, end: tok.char_end, pos: effective });
      const change = engine.record(v, {
        kind: 'pos_override',
        char_start: tok.char_start,
        char_end: tok.char_end,
        before: prev ?? '',
        after: effective ?? '',
        pos: effective,
      });
      st.snaps.set(change.id, { block: clone(f.block), runs: clone(f.runs), overrides: before });
      return wrap(changed(engine, v, change));
    }

    if (sub === 'undo' && ctx.method === 'POST') {
      // find the target the way the core does; our own kinds are undone here, everything else by the core
      let target: MockVariant['changes'][number] | undefined;
      for (let i = v.changes.length - 1; i >= 0; i--) {
        const c = v.changes[i]!;
        if (c.kind === 'undo' || c.kind === 'redo') continue;
        let undone = false;
        for (const x of v.changes)
          if (x.undoes === c.id)
            undone = x.kind === 'undo' ? true : x.kind === 'redo' ? false : undone;
        if (!undone) {
          target = c;
          break;
        }
      }
      const preUndo = takeSnap();
      const remember2 = (res: MockResponse): MockResponse => {
        const ch = (res.body as { change?: { kind?: string; undoes?: string } } | undefined)
          ?.change;
        if (res.status < 300 && ch?.kind === 'undo' && ch.undoes) {
          const line = st.redo.get(v.id) ?? [];
          line.push({ targetId: ch.undoes, post: preUndo });
          st.redo.set(v.id, line);
        }
        return res;
      };
      if (target && OWN_KINDS.has(target.kind)) {
        if ('expected_revision' in body) {
          const stale = engine.checkRevision(v, body);
          if (stale) return stale;
        }
        const snap = st.snaps.get(target.id);
        const extra: Record<string, unknown> = {};
        if (snap) {
          f.block = clone(snap.block);
          f.runs = clone(snap.runs);
          f.overrides = clone(snap.overrides);
          if (snap.text !== undefined) {
            v.current_text = snap.text;
            v.marks = (snap.marks ?? []) as MockVariant['marks'];
            v.page_breaks = snap.breaks ?? v.page_breaks;
            extra.char_start = 0;
            extra.char_end = target.after.length;
          }
        }
        const change = engine.record(v, {
          kind: 'undo',
          before: target.after,
          after: target.before,
          undoes: target.id,
          ...extra,
        });
        return remember2(wrap(changed(engine, v, change)));
      }
      // The core mock undoes the rest, below; the redo line is kept either way.
      afterCoreUndo = remember2;
    }

    // ---- everything else: the core does the work, then formatting follows the text
    const isWrite = ctx.method !== 'GET';
    const lex: string | null = (() => {
      if (sub !== 'cycle') return null;
      const o = f.overrides.find((x) => x.start === body.char_start);
      return o ? v.current_text.slice(o.start, o.end).toLowerCase() : null;
    })();
    const priorPos = lex !== null ? LEXICON_POS[lex] : undefined;
    if (lex !== null) LEXICON_POS[lex] = f.overrides.find((x) => x.start === body.char_start)!.pos;
    st.busy = true;
    let res: MockResponse;
    try {
      res = engine.route(ctx.method, ctx.path, body);
    } finally {
      st.busy = false;
      if (lex !== null) {
        if (priorPos === undefined) delete LEXICON_POS[lex];
        else LEXICON_POS[lex] = priorPos;
      }
    }
    afterCoreUndo?.(res);
    if (isWrite && res.status < 300) {
      const change = (res.body as { change?: Record<string, unknown> } | undefined)?.change;
      if (
        change &&
        ['manual', 'swap', 'cycle', 'revert', 'undo'].includes(String(change.kind)) &&
        typeof change.char_start === 'number' &&
        typeof change.char_end === 'number'
      ) {
        const after = String(change.after ?? '');
        f.runs = remapRuns(f.runs, change.char_start, change.char_end, after.length);
        f.overrides = remapOverrides(f.overrides, change.char_start, change.char_end, after.length);
        // The core mock leaves marks where they were: drop the ones an edit overlaps, shift the ones after it.
        const cs = change.char_start;
        const ce = change.char_end;
        const delta = after.length - (ce - cs);
        const kind = String(change.kind);
        const kept = v.marks
          .filter((m) => kind !== 'manual' || m.end <= cs || m.start >= ce)
          .map((m) =>
            m.start >= ce && m.start > cs
              ? { ...m, start: m.start + delta, end: m.end + delta }
              : m,
          );
        v.marks.splice(0, v.marks.length, ...kept);
      }
    }
    return wrap(res);
  } catch (e) {
    if (e instanceof Bad) return engine.err('invalid_format', e.message, 422);
    throw e;
  }
}
