import type { QuerySpec, RegionLevelName, SurpriseScope } from '../../../api/types';

/**
 * Query specs for Observe (domain-spec "Query spec"): text, arithmetic (weighted terms) and axis.
 * Port of godot/speculate/observe/sp_query.gd. Free text that reads as `a + b - c` is detected as arithmetic.
 * Pure functions, no UI.
 */

export const MAX_TERMS = 8;
export const MAX_TEXT = 2000;
export const MIN_BOTH = 2;
export const MAX_BOTH = 4;
export const MAX_EXAMPLES = 20;
export const MINUS = '\u2212';

export interface Term {
  text: string;
  weight: number;
}
/** What the query bar edits: one mode per query kind. */
/** A region query is made by clicking a region, not typed, so the bar has no mode for it. */
export type QueryMode = Exclude<QuerySpec['kind'], 'region'>;
export type { QueryKind, SurpriseScope } from '../../../api/types';

export interface Analysis {
  ok: boolean;
  kind: QueryMode;
  spec: QuerySpec | null;
  error: string;
  /** True when free text in text mode was recognised as an arithmetic expression. */
  detected: boolean;
}

function fail(kind: QueryMode, message: string): Analysis {
  return { ok: false, kind, spec: null, error: message, detected: false };
}

export function textSpec(value: string): QuerySpec {
  return { kind: 'text', text: value.trim() };
}

export function arithmeticSpec(terms: readonly { text: string; weight?: number }[]): QuerySpec {
  return {
    kind: 'arithmetic',
    terms: terms.map((t) => ({ text: String(t.text ?? '').trim(), weight: Number(t.weight ?? 1) })),
  };
}

/** `sea & grief`: a passage must match every term. */
export function bothSpec(terms: readonly string[]): QuerySpec {
  return { kind: 'both', terms: terms.map((t) => String(t ?? '').trim()) };
}

export function examplesSpec(like: readonly string[], unlike: readonly string[] = []): QuerySpec {
  const spec: QuerySpec = { kind: 'examples', like: [...new Set(like)] };
  const no = [...new Set(unlike)];
  if (no.length > 0) spec.unlike = no;
  return spec;
}

export function contrastSpec(
  target: readonly string[],
  against: readonly string[] = [],
): QuerySpec {
  const spec: QuerySpec = { kind: 'contrast', target: [...new Set(target)] };
  if (against.length > 0) spec.against = [...new Set(against)];
  return spec;
}

export function surpriseSpec(scope: SurpriseScope, near = ''): QuerySpec {
  const spec: QuerySpec = { kind: 'surprise', scope };
  if (near.trim() !== '') spec.near = near.trim();
  return spec;
}

/**
 * Bridges: passages whose neighbours split between two regions. With `between` (two different region ids at `level`)
 * only the passages that bridge exactly those two; `labels` are their names, for the display.
 */
export function bridgeSpec(
  level: RegionLevelName = 'fine',
  between?: readonly [number, number] | null,
  labels?: readonly [string, string] | null,
): QuerySpec {
  const spec: Extract<QuerySpec, { kind: 'bridge' }> = { kind: 'bridge', level };
  if (between) {
    spec.between = [between[0], between[1]];
    if (labels) spec.labels = [labels[0], labels[1]];
  }
  return spec;
}

export function axisSpec(negative: string, positive: string, anchor = ''): QuerySpec {
  const spec: QuerySpec = { kind: 'axis', negative: negative.trim(), positive: positive.trim() };
  if (anchor.trim() !== '') spec.anchor = anchor.trim();
  return spec;
}

/** True for strings such as `sea + storm - calm`. A hyphen only counts as minus when a space precedes it. */
export function looksArithmetic(t: string): boolean {
  return /\S\s*\+\s*\S|\S\s+[-\u2212\u2013]\s*\S|^\s*[-\u2212\u2013]\s*\S+\s*\+|\S\s+[-+\u2212\u2013]$/.test(
    t,
  );
}

function makeTerm(piece: string, sign: number): Term {
  const m = /^(\d+(?:\.\d+)?)\s*[*\u00d7]\s*(.+)$/.exec(piece);
  if (m && parseFloat(m[1]!) > 0) return { text: m[2]!.trim(), weight: sign * parseFloat(m[1]!) };
  return { text: piece, weight: sign };
}

/** Splits `a + 2*b - c` into terms. */
export function termsFromText(t: string): { terms: Term[]; error: string } {
  const terms: Term[] = [];
  let sign = 1;
  let cur = '';
  const n = t.length;
  let pendingSign = false;
  for (let i = 0; i <= n; i++) {
    const ch = i < n ? t[i]! : '';
    const prev = i > 0 ? t[i - 1]! : ' ';
    let isOp = false;
    if (ch === '+') isOp = true;
    else if (
      (ch === '-' || ch === MINUS || ch === '\u2013') &&
      (i === 0 || prev === ' ' || prev === '\t' || cur.trim() === '')
    )
      isOp = true;
    if (isOp || ch === '') {
      const piece = cur.trim();
      if (piece !== '') {
        terms.push(makeTerm(piece, sign));
        pendingSign = false;
      } else if (ch !== '' && !(terms.length === 0 && i === 0) && pendingSign) {
        return {
          terms: [],
          error: 'Two operators in a row. Each + or \u2212 needs a term after it.',
        };
      }
      if (ch !== '') {
        sign = ch === '+' ? 1 : -1;
        pendingSign = true;
      }
      cur = '';
    } else cur += ch;
  }
  if (pendingSign)
    return { terms: [], error: 'The expression ends with an operator. Add a term after it.' };
  if (terms.length === 0) return { terms: [], error: 'Add at least one term.' };
  if (terms.length > MAX_TERMS)
    return { terms: [], error: `Arithmetic queries take up to ${MAX_TERMS} terms.` };
  return { terms, error: '' };
}

/** "" when the spec is acceptable to the engine, else a short message. */
export function validate(spec: QuerySpec | null | undefined): string {
  if (!spec) return 'Unknown query kind.';
  switch (spec.kind) {
    case 'text':
      return spec.text.trim() !== '' ? '' : 'Type a word, a phrase or an expression to search.';
    case 'arithmetic': {
      const terms = spec.terms ?? [];
      if (terms.length === 0 || terms.length > MAX_TERMS)
        return `Arithmetic queries take 1\u2013${MAX_TERMS} terms.`;
      for (const t of terms) {
        if ((t.text ?? '').trim() === '') return 'Every term needs some text.';
        if (Number(t.weight ?? 1) === 0) return "A term's weight cannot be zero.";
      }
      return '';
    }
    case 'axis':
      if (spec.negative.trim() === '' || spec.positive.trim() === '')
        return 'Axis queries need both a negative and a positive end.';
      return '';
    case 'both':
      if (spec.terms.length < MIN_BOTH || spec.terms.length > MAX_BOTH)
        return `Use ${MIN_BOTH}–${MAX_BOTH} terms.`;
      if (spec.terms.some((t) => t.trim() === '')) return 'Every term needs some text.';
      return '';
    case 'examples':
      if (spec.like.length < 1 || spec.like.length > MAX_EXAMPLES)
        return `Pick 1–${MAX_EXAMPLES} passages you like.`;
      if ((spec.unlike ?? []).length > MAX_EXAMPLES)
        return `Pick up to ${MAX_EXAMPLES} passages you do not like.`;
      return '';
    case 'contrast': {
      if (spec.target.length === 0)
        return 'Choose the source or sources to find distinctive passages in.';
      if (spec.against && spec.against.length === 0) return 'Choose what to contrast against.';
      if (spec.against?.some((id) => spec.target.includes(id)))
        return 'A source cannot be on both sides of the comparison.';
      return '';
    }
    case 'surprise':
      return spec.scope === 'neighbours' || spec.scope === 'book'
        ? ''
        : 'Choose nearby passages or the whole source.';
    case 'bridge': {
      if (spec.level !== undefined && spec.level !== 'coarse' && spec.level !== 'fine')
        return 'Choose large or small regions.';
      const b = spec.between;
      if (!b) return '';
      return Number.isInteger(b[0]) &&
        Number.isInteger(b[1]) &&
        b[0] >= 0 &&
        b[1] >= 0 &&
        b[0] !== b[1]
        ? ''
        : 'Choose two different regions, or none.';
    }
    case 'region':
      return (spec.level === 'coarse' || spec.level === 'fine') &&
        Number.isInteger(spec.region) &&
        spec.region >= 0
        ? ''
        : 'Choose a region on the Overview.';
  }
  return 'Unknown query kind.';
}

export function analyze(text: string, mode: QueryMode = 'text'): Analysis {
  const t = text.trim();
  if (t === '') return fail('text', 'Type a word, a phrase or an expression to search.');
  if (mode === 'text' && (AXIS_SEPARATOR.test(t) || t.includes('&')) && t.length <= MAX_TEXT) {
    const a = parseAny(t);
    if (a.kind === 'axis' || a.kind === 'both') return { ...a, detected: true };
  }
  if (mode === 'arithmetic' || (mode === 'text' && looksArithmetic(t))) {
    const parsed = termsFromText(t);
    if (parsed.error !== '') return fail('arithmetic', parsed.error);
    const spec = arithmeticSpec(parsed.terms);
    const bad = validate(spec);
    return { ok: bad === '', kind: 'arithmetic', spec, error: bad, detected: mode === 'text' };
  }
  if (t.length > MAX_TEXT) return fail('text', `Queries can be up to ${MAX_TEXT} characters.`);
  return { ok: true, kind: 'text', spec: { kind: 'text', text: t }, error: '', detected: false };
}

/** Axis separators people can type: `\u2194` itself, or `<->` and `<=>` on a keyboard without it. */
const AXIS_SEPARATOR = /\s*(?:<->|<=>|\u2194)\s*/;

/** Any of the three kinds from one string: `calm \u2194 violent about sea` (or `calm <-> violent`) is an axis, `a + b \u2212 c` arithmetic, else text. */
export function parseAny(raw: string): Analysis {
  const t = raw.trim();
  const sep = AXIS_SEPARATOR.exec(t);
  if (sep) {
    const neg = t.slice(0, sep.index).trim();
    let rest = t.slice(sep.index + sep[0].length).trim();
    let anchor = '';
    const m = /,?\s*\(?\s*(?:near|about)\s+["\u201c]?([^"\u201d)]+)["\u201d]?\s*\)?\s*$/i.exec(
      rest,
    );
    if (m) {
      anchor = m[1]!.trim();
      rest = rest.slice(0, m.index).trim();
    }
    const spec = axisSpec(neg, rest, anchor);
    const bad = validate(spec);
    return { ok: bad === '', kind: 'axis', spec, error: bad, detected: false };
  }
  const both = parseBoth(t);
  if (both) return both;
  return analyze(t, 'text');
}

/** `sea & grief` (2–4 terms joined by &) is a "both" query; anything else with & stays text. */
function parseBoth(t: string): Analysis | null {
  if (!t.includes('&') || t.length > MAX_TEXT) return null;
  const terms = t.split('&').map((x) => x.trim());
  if (terms.length < 2) return null;
  const spec = bothSpec(terms);
  const bad = validate(spec);
  return { ok: bad === '', kind: 'both', spec, error: bad, detected: false };
}

export function fmtWeight(w: number): string {
  return Number.isInteger(w) ? String(w) : String(w);
}

export function termsToText(terms: readonly { text: string; weight?: number }[]): string {
  const parts: string[] = [];
  terms.forEach((d, i) => {
    const w = Number(d.weight ?? 1);
    let body = String(d.text ?? '');
    if (Math.abs(w) !== 1) body = `${fmtWeight(Math.abs(w))} \u00d7 ${body}`;
    if (i === 0) parts.push(w < 0 ? MINUS + body : body);
    else parts.push((w < 0 ? `${MINUS} ` : '+ ') + body);
  });
  return parts.join(' ');
}

/** Same strings the engine returns (`display`), used before a response arrives. */
export function display(
  spec: QuerySpec,
  sourceTitles: Readonly<Record<string, string>> = {},
): string {
  switch (spec.kind) {
    case 'text':
      return `"${spec.text}"`;
    case 'arithmetic':
      return termsToText(spec.terms);
    case 'axis': {
      let s = `${spec.negative} \u2194 ${spec.positive}`;
      if (spec.anchor) s += `, about "${spec.anchor}"`;
      return s;
    }
    case 'both':
      return spec.terms.join(' & ');
    case 'examples': {
      const n = spec.like.length;
      const s = `like ${n} ${n === 1 ? 'passage' : 'passages'}`;
      return spec.unlike && spec.unlike.length > 0 ? `${s}, not ${spec.unlike.length}` : s;
    }
    case 'contrast': {
      const names = (ids: readonly string[]) => ids.map((id) => sourceTitles[id] ?? id).join(', ');
      const against = spec.against && spec.against.length > 0 ? names(spec.against) : 'the rest';
      return `distinctive passages: ${names(spec.target)} vs ${against}`;
    }
    case 'surprise': {
      const s = `outliers (${spec.scope === 'book' ? 'compared with the whole source' : 'compared with nearby passages'})`;
      return spec.near ? `${s} about "${spec.near}"` : s;
    }
    case 'region':
      return spec.label ? `region: ${spec.label}` : `region ${spec.region}`;
    case 'bridge': {
      if (!spec.between) return 'bridges between regions';
      const name = (k: 0 | 1) => spec.labels?.[k]?.trim() || `region ${spec.between![k]}`;
      return `bridges between ${name(0)} and ${name(1)}`;
    }
  }
}

export function kindLabel(kind: string): string {
  return (
    (
      {
        text: 'Text',
        arithmetic: 'Arithmetic',
        axis: 'Axis',
        both: 'Both',
        examples: 'Examples',
        contrast: 'Distinctive passages',
        surprise: 'Outliers',
        region: 'Region',
        bridge: 'Bridges',
      } as Record<string, string>
    )[kind] ?? 'Text'
  );
}

export interface EditState {
  mode: QueryMode;
  text: string;
  terms: Term[];
  negative: string;
  positive: string;
  anchor: string;
  /** Both: the 2-4 term fields. */
  both: string[];
  like: string[];
  unlike: string[];
  target: string[];
  /** Contrast: chosen sources to compare against; empty means the rest of the database. */
  against: string[];
  scope: SurpriseScope;
  near: string;
  /** Bridges: the size of region to look between, and the two regions (ids as chosen, '' for any). */
  bridgeLevel: RegionLevelName;
  bridgeA: string;
  bridgeB: string;
}

/** Editor state for a stored spec. */
export function editState(spec: QuerySpec): EditState {
  const st: EditState = {
    mode: spec.kind === 'region' ? 'text' : spec.kind,
    text: '',
    terms: [],
    negative: '',
    positive: '',
    anchor: '',
    both: [],
    like: [],
    unlike: [],
    target: [],
    against: [],
    scope: 'neighbours',
    near: '',
    bridgeLevel: 'fine',
    bridgeA: '',
    bridgeB: '',
  };
  if (spec.kind === 'text') st.text = spec.text;
  else if (spec.kind === 'arithmetic') {
    st.terms = spec.terms.map((t) => ({ text: t.text, weight: t.weight ?? 1 }));
    st.text = termsToText(st.terms);
  } else if (spec.kind === 'axis') {
    st.negative = spec.negative;
    st.positive = spec.positive;
    st.anchor = spec.anchor ?? '';
  } else if (spec.kind === 'both') {
    st.both = [...spec.terms];
    st.text = display(spec);
  } else if (spec.kind === 'examples') {
    st.like = [...spec.like];
    st.unlike = [...(spec.unlike ?? [])];
  } else if (spec.kind === 'contrast') {
    st.target = [...spec.target];
    st.against = [...(spec.against ?? [])];
  } else if (spec.kind === 'surprise') {
    st.scope = spec.scope;
    st.near = spec.near ?? '';
  } else if (spec.kind === 'bridge') {
    st.bridgeLevel = spec.level ?? 'fine';
    st.bridgeA = spec.between ? String(spec.between[0]) : '';
    st.bridgeB = spec.between ? String(spec.between[1]) : '';
  }
  return st;
}

/** Stable signature of a (db, spec, n, per_source) request: whether a saved group still matches. */
export function signature(dbId: string, spec: QuerySpec, topN: number, perSource: boolean): string {
  return `${dbId}|${JSON.stringify(spec)}|${topN}|${perSource}`;
}

// ---------------------------------------------------------------------------------------------- matching words

const STOP = new Set(
  'the and for are but not you all any can had was with that this from over into near its his her our out who how has have were they them than then when what will would about'.split(
    ' ',
  ),
);

/** Words of the query that can be matched literally: text words, positive arithmetic terms, axis end and anchor. */
export function queryWords(spec: QuerySpec | null | undefined): string[] {
  if (!spec) return [];
  const raw: string[] = [];
  if (spec.kind === 'text') raw.push(spec.text);
  else if (spec.kind === 'arithmetic') {
    for (const t of spec.terms) if ((t.weight ?? 1) > 0) raw.push(t.text);
  } else if (spec.kind === 'axis') {
    raw.push(spec.positive);
    if (spec.anchor) raw.push(spec.anchor);
  } else if (spec.kind === 'both') raw.push(...spec.terms);
  else if (spec.kind === 'surprise' && spec.near) raw.push(spec.near);
  const out: string[] = [];
  for (const r of raw)
    for (const m of r.matchAll(/[\p{L}\p{N}'\u2019]+/gu)) {
      const w = m[0].toLowerCase();
      if (w.length >= 3 && !STOP.has(w) && !out.includes(w)) out.push(w);
    }
  return out;
}

export interface Segment {
  text: string;
  hit: boolean;
  /** The word is one the Must contain filter requires (marked more strongly than a matching word). */
  required?: boolean;
}

function reEscape(s: string): string {
  return s.replace(/[\\.^$|?*+()[\]{}-]/g, '\\$&');
}

/** `text` split into segments; whole-word matches of `words` (and simple plural/-ed/-ing forms) have hit=true. */
export function highlightSegments(text: string, words: readonly string[]): Segment[] {
  if (words.length === 0 || text === '') return [{ text, hit: false }];
  const stems = words.map((w) => {
    for (const suf of ['ing', 'ed', 'es', 's'])
      if (w.length > suf.length + 3 && w.endsWith(suf)) return w.slice(0, w.length - suf.length);
    return w;
  });
  let rx: RegExp;
  try {
    rx = new RegExp(`\\b(${stems.map(reEscape).join('|')})\\p{L}{0,4}\\b`, 'giu');
  } catch {
    return [{ text, hit: false }];
  }
  const out: Segment[] = [];
  let last = 0;
  for (const m of text.matchAll(rx)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ text: text.slice(last, at), hit: false });
    out.push({ text: m[0], hit: true });
    last = at + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), hit: false });
  return out;
}

/**
 * Like {@link highlightSegments}, and the words the Must contain filter requires are marked exactly (a whole word, any
 * case, curly apostrophes read as straight ones). `required` are lowercase words, as the engine reports them.
 */
export function highlightWithRequired(
  text: string,
  words: readonly string[],
  required: readonly string[],
): Segment[] {
  const need = required.filter((w) => w !== '');
  if (need.length === 0) return highlightSegments(text, words);
  let rx: RegExp;
  try {
    const alt = need
      .map((w) => reEscape(w).replace(/'/g, "['’‘ʼ]").replace(/\s+/g, '\\s+'))
      .join('|');
    rx = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alt})(?![\\p{L}\\p{N}_])`, 'giu');
  } catch {
    return highlightSegments(text, words);
  }
  const out: Segment[] = [];
  let last = 0;
  for (const m of text.matchAll(rx)) {
    const at = m.index ?? 0;
    if (at > last) out.push(...highlightSegments(text.slice(last, at), words));
    out.push({ text: m[0], hit: true, required: true });
    last = at + m[0].length;
  }
  if (last < text.length) out.push(...highlightSegments(text.slice(last), words));
  return out;
}
