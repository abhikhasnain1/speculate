// The engine's format runs (sorted, disjoint, sparse) <-> TipTap marks, and the run algebra Compose needs to turn
// "the editor now looks like this" into the smallest /format request.
import { RISO_INK_BY_ID, tint as tintColour } from '../../../ui';
import type { EngineRun } from '../api';

export type FontKey = 'serif' | 'sans' | 'display' | 'mono';

export interface RunAttrs {
  bold?: true;
  italic?: true;
  underline?: true;
  strike?: true;
  color?: string;
  highlight?: string;
  case?: 'upper' | 'lower';
  size_step?: number;
  font?: FontKey;
}
export const RUN_ATTR_KEYS = [
  'bold',
  'italic',
  'underline',
  'strike',
  'color',
  'highlight',
  'case',
  'size_step',
  'font',
] as const;
type AttrKey = (typeof RUN_ATTR_KEYS)[number];

export interface Span<A = RunAttrs> {
  start: number;
  end: number;
  attrs: A;
}

export const FONT_CSS: Record<FontKey, string> = {
  serif: 'Newsreader',
  sans: 'Inter',
  display: 'Fraunces',
  mono: 'JetBrains Mono',
};
export const FONT_STACK: Record<FontKey, string> = {
  serif: 'var(--font-read)',
  sans: 'var(--font-ui)',
  // the poem's display face stays Fraunces (what a zine prints); the interface display face is not the poem's
  display: "'Fraunces', 'Newsreader', Georgia, serif",
  mono: 'var(--font-mono)',
};

export function fontKeyFor(family: string | null | undefined): FontKey | null {
  if (!family) return null;
  const clean = family.replace(/["']/g, '').split(',')[0]?.trim().toLowerCase() ?? '';
  for (const [k, v] of Object.entries(FONT_CSS)) if (v.toLowerCase() === clean) return k as FontKey;
  return null;
}

const STEP_RATIO = 1.125;
export function stepToPx(step: number, base: number): number {
  return Math.round(base * STEP_RATIO ** step * 2) / 2;
}
export function pxToStep(px: number, base: number): number {
  if (!Number.isFinite(px) || px <= 0 || base <= 0) return 0;
  const s = Math.round(Math.log(px / base) / Math.log(STEP_RATIO));
  return Math.max(-3, Math.min(6, s));
}

/** Engine colours are "#RRGGBB" or {ink, tint}. The editor works in CSS strings. */
export function colourToCss(c: unknown): string | undefined {
  if (typeof c === 'string') return c.toLowerCase();
  if (c && typeof c === 'object') {
    const o = c as { ink?: unknown; tint?: unknown };
    const ink = typeof o.ink === 'string' ? RISO_INK_BY_ID[o.ink]?.hex : undefined;
    if (ink) return tintColour(ink, typeof o.tint === 'number' ? o.tint : 100).toLowerCase();
  }
  return undefined;
}

export function attrsOfRun(run: EngineRun): RunAttrs {
  const a: RunAttrs = {};
  if (run.bold) a.bold = true;
  if (run.italic) a.italic = true;
  if (run.underline) a.underline = true;
  if (run.strike) a.strike = true;
  const color = colourToCss(run.color);
  if (color) a.color = color;
  const hl = colourToCss(run.highlight);
  if (hl) a.highlight = hl;
  if (run.case === 'upper' || run.case === 'lower') a.case = run.case;
  if (run.size_step) a.size_step = run.size_step;
  if (run.font) a.font = run.font;
  return a;
}

export function attrsEqual(a: RunAttrs, b: RunAttrs): boolean {
  for (const k of RUN_ATTR_KEYS) if (a[k] !== b[k]) return false;
  return true;
}
export function attrsEmpty(a: RunAttrs): boolean {
  return RUN_ATTR_KEYS.every((k) => a[k] === undefined);
}

export function spansOfRuns(runs: readonly EngineRun[]): Span[] {
  const out: Span[] = [];
  for (const r of runs) {
    const attrs = attrsOfRun(r);
    if (!attrsEmpty(attrs)) out.push({ start: r.start, end: r.end, attrs });
  }
  return out;
}

/** Merge adjacent spans with equal attributes and drop empty ones. Input must be sorted and disjoint. */
export function normaliseSpans(spans: readonly Span[]): Span[] {
  const out: Span[] = [];
  for (const s of spans) {
    if (s.end <= s.start || attrsEmpty(s.attrs)) continue;
    const last = out[out.length - 1];
    if (last && last.end === s.start && attrsEqual(last.attrs, s.attrs)) last.end = s.end;
    else out.push({ start: s.start, end: s.end, attrs: { ...s.attrs } });
  }
  return out;
}

function attrsAt(spans: readonly Span[], cursor: { i: number }, from: number): RunAttrs {
  while (cursor.i < spans.length && (spans[cursor.i] as Span).end <= from) cursor.i++;
  const s = spans[cursor.i];
  return s && s.start <= from ? s.attrs : {};
}

/** The /format `runs_set` that turns formatting `oldSpans` into `newSpans` (exact, minimal intervals). */
export function diffRuns(
  oldSpans: readonly Span[],
  newSpans: readonly Span[],
): Record<string, unknown>[] {
  const cuts = new Set<number>();
  for (const s of oldSpans) {
    cuts.add(s.start);
    cuts.add(s.end);
  }
  for (const s of newSpans) {
    cuts.add(s.start);
    cuts.add(s.end);
  }
  const points = [...cuts].sort((x, y) => x - y);
  const oi = { i: 0 };
  const ni = { i: 0 };
  const out: { start: number; end: number; attrs: RunAttrs }[] = [];
  for (let k = 0; k + 1 < points.length; k++) {
    const from = points[k] as number;
    const to = points[k + 1] as number;
    const before = attrsAt(oldSpans, oi, from);
    const after = attrsAt(newSpans, ni, from);
    if (attrsEqual(before, after)) continue;
    const last = out[out.length - 1];
    if (last && last.end === from && attrsEqual(last.attrs, after)) last.end = to;
    else out.push({ start: from, end: to, attrs: after });
  }
  return out.map((o) => {
    const item: Record<string, unknown> = { start: o.start, end: o.end };
    for (const k of RUN_ATTR_KEYS) item[k] = removal(k, o.attrs[k]);
    return item;
  });
}

function removal(k: AttrKey, v: unknown): unknown {
  if (v !== undefined) return v;
  if (k === 'size_step') return 0;
  if (k === 'color' || k === 'highlight' || k === 'case' || k === 'font') return null;
  return false;
}

// ---- TipTap marks -------------------------------------------------------------------------------------------------
export interface MarkSpec {
  type: string;
  attrs?: Record<string, unknown>;
}

/** TipTap marks for one run. `blockSize` is the block's font size in px (size steps are relative to it). */
export function marksForAttrs(a: RunAttrs, blockSize: number): MarkSpec[] {
  const out: MarkSpec[] = [];
  if (a.bold) out.push({ type: 'bold' });
  if (a.italic) out.push({ type: 'italic' });
  if (a.underline) out.push({ type: 'underline' });
  if (a.strike) out.push({ type: 'strike' });
  if (a.highlight) out.push({ type: 'highlight', attrs: { color: a.highlight } });
  const style: Record<string, unknown> = {};
  if (a.color) style.color = a.color;
  if (a.font) style.fontFamily = FONT_CSS[a.font];
  if (a.size_step) style.fontSize = `${stepToPx(a.size_step, blockSize)}px`;
  if (a.case) style.textTransform = a.case === 'upper' ? 'uppercase' : 'lowercase';
  if (Object.keys(style).length) out.push({ type: 'textStyle', attrs: style });
  return out;
}

/** Read the run attributes back out of a node's marks. Block-level marks (line height, letter spacing) are ignored. */
export function attrsForMarks(
  marks: readonly { type: { name: string }; attrs: Record<string, unknown> }[],
  blockSize: number,
): RunAttrs {
  const a: RunAttrs = {};
  for (const m of marks) {
    switch (m.type.name) {
      case 'bold':
        a.bold = true;
        break;
      case 'italic':
        a.italic = true;
        break;
      case 'underline':
        a.underline = true;
        break;
      case 'strike':
        a.strike = true;
        break;
      case 'highlight': {
        const c = m.attrs.color;
        if (typeof c === 'string' && c) a.highlight = c.toLowerCase();
        break;
      }
      case 'textStyle': {
        const at = m.attrs;
        if (typeof at.color === 'string' && at.color) a.color = at.color.toLowerCase();
        const f = fontKeyFor(at.fontFamily as string | null);
        if (f) a.font = f;
        if (typeof at.fontSize === 'string' && at.fontSize) {
          const step = pxToStep(Number.parseFloat(at.fontSize), blockSize);
          if (step !== 0) a.size_step = step;
        }
        if (at.textTransform === 'uppercase') a.case = 'upper';
        else if (at.textTransform === 'lowercase') a.case = 'lower';
        break;
      }
      default:
        break;
    }
  }
  return a;
}

/** Split `text` into text-node pieces at every span boundary: [{text, attrs, start, end}] (absolute offsets from `base`). */
export function piecesOf(
  text: string,
  base: number,
  spans: readonly Span[],
): { text: string; start: number; end: number; attrs: RunAttrs }[] {
  const end = base + text.length;
  const out: { text: string; start: number; end: number; attrs: RunAttrs }[] = [];
  let at = base;
  for (const s of spans) {
    if (s.end <= at || s.start >= end) continue;
    const a = Math.max(s.start, base);
    const b = Math.min(s.end, end);
    if (a > at) out.push({ text: text.slice(at - base, a - base), start: at, end: a, attrs: {} });
    out.push({ text: text.slice(a - base, b - base), start: a, end: b, attrs: s.attrs });
    at = b;
    if (at >= end) break;
  }
  if (at < end) out.push({ text: text.slice(at - base), start: at, end, attrs: {} });
  return out;
}

/** The block-level CSS Compose applies to the sheet (font, size, leading, tracking, alignment, colour). */
export function blockStyle(block: Record<string, unknown> | undefined): Record<string, string> {
  const b = block ?? {};
  const font = (b.font as FontKey | undefined) ?? 'serif';
  const style: Record<string, string> = {
    '--cmp-font': FONT_STACK[font] ?? FONT_STACK.serif,
    '--cmp-size': `${typeof b.size === 'number' ? b.size : 18}px`,
    '--cmp-leading': String(typeof b.leading === 'number' ? b.leading : 1.5),
    '--cmp-tracking': `${typeof b.tracking === 'number' ? b.tracking : 0}em`,
    '--cmp-align': typeof b.align === 'string' ? b.align : 'left',
  };
  const color = colourToCss(b.color);
  // the engine's default block colour is the light-theme ink: only a chosen colour overrides the app's ink
  if (color && color !== '#1c1a17') style['--cmp-color'] = color;
  return style;
}
