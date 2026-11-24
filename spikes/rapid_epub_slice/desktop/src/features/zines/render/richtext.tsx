// Delta (text + style runs, the engine's format layer) as display output, and the conversion to and from TipTap JSON
// for in-place editing. Display output is plain spans so thumbnails, the canvas and print are one code path.
import { Fragment } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { BlockFormat, Colour, Delta, DeltaRun } from '../model';
import { isInk } from '../model';
import { colourOf, defaultInk } from './env';
import type { RenderEnv } from './env';
import { highlightStyle } from '../compose-effects';

export const FONT_STACK: Record<string, string> = {
  serif: "'Newsreader', Georgia, serif",
  sans: "'Inter', system-ui, sans-serif",
  display: "'Fraunces', 'Newsreader', serif",
  mono: "'JetBrains Mono', ui-monospace, monospace",
};
export const SIZE_STEP_FACTOR: Record<number, number> = {
  [-3]: 0.6,
  [-2]: 0.7,
  [-1]: 0.85,
  0: 1,
  1: 1.25,
  2: 1.6,
  3: 2,
  4: 2.5,
  5: 3.2,
  6: 4,
};
export function stepFromFactor(f: number): number {
  let best = 0;
  let d = Infinity;
  for (const [step, factor] of Object.entries(SIZE_STEP_FACTOR)) {
    const dd = Math.abs(factor - f);
    if (dd < d) {
      d = dd;
      best = Number(step);
    }
  }
  return best;
}

type Attrs = Omit<DeltaRun, 'start' | 'end'>;
export interface Segment {
  text: string;
  attrs: Attrs;
}

/** Split delta text into paragraphs of segments with merged attributes. */
export function paragraphs(delta: Delta): Segment[][] {
  const { text, runs } = delta;
  const cuts = new Set<number>([0, text.length]);
  for (const r of runs) {
    cuts.add(Math.max(0, Math.min(text.length, r.start)));
    cuts.add(Math.max(0, Math.min(text.length, r.end)));
  }
  for (let i = 0; i < text.length; i++)
    if (text[i] === '\n') {
      cuts.add(i);
      cuts.add(i + 1);
    }
  const points = [...cuts].sort((a, b) => a - b);
  const paras: Segment[][] = [[]];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const piece = text.slice(a, b);
    if (piece === '\n') {
      paras.push([]);
      continue;
    }
    if (!piece) continue;
    const attrs: Attrs = {};
    for (const r of runs) {
      if (r.start <= a && r.end >= b) {
        for (const [k, v] of Object.entries(r))
          if (k !== 'start' && k !== 'end' && v !== null && v !== undefined)
            (attrs as Record<string, unknown>)[k] = v;
      }
    }
    paras[paras.length - 1]!.push({ text: piece, attrs });
  }
  return paras;
}

export function segmentStyle(attrs: Attrs, env: RenderEnv): CSSProperties {
  const s: CSSProperties = {};
  if (attrs.bold) s.fontWeight = 700;
  if (attrs.italic) s.fontStyle = 'italic';
  const deco = [attrs.underline ? 'underline' : '', attrs.strike ? 'line-through' : '']
    .filter(Boolean)
    .join(' ');
  if (deco) s.textDecoration = deco;
  if (attrs.color) s.color = colourOf(env, attrs.color);
  if (attrs.highlight) {
    const bg = colourOf(env, attrs.highlight);
    if (env.layer) s.backgroundColor = bg;
    else Object.assign(s, highlightStyle(bg));
    if (attrs.color) s.color = colourOf(env, attrs.color);
    else if (env.layer) s.color = 'inherit';
  }
  if (attrs.case) s.textTransform = attrs.case === 'upper' ? 'uppercase' : 'lowercase';
  if (attrs.size_mult) s.fontSize = `${attrs.size_mult}em`;
  else if (attrs.size_step) s.fontSize = `${SIZE_STEP_FACTOR[attrs.size_step] ?? 1}em`;
  if (attrs.font) s.fontFamily = FONT_STACK[attrs.font];
  return s;
}

export function blockStyle(block: BlockFormat, env: RenderEnv): CSSProperties {
  return {
    fontFamily: FONT_STACK[block.font ?? 'serif'],
    lineHeight: block.leading ?? 1.35,
    letterSpacing: block.tracking ? `${block.tracking}em` : undefined,
    textAlign: block.align ?? 'left',
    color: colourOf(env, block.color ?? defaultInk(env)),
  };
}

export function DeltaText({ delta, env }: { delta: Delta; env: RenderEnv }) {
  const paras = paragraphs(delta);
  return (
    <>
      {paras.map((segs, i) => (
        <p key={i} className="zf-p">
          {segs.length === 0 ? (
            <br />
          ) : (
            segs.map((s, j) => (
              <Fragment key={j}>
                {Object.keys(s.attrs).length ? (
                  <span style={segmentStyle(s.attrs, env)}>{s.text}</span>
                ) : (
                  s.text
                )}
              </Fragment>
            ))
          )}
        </p>
      ))}
    </>
  );
}

// ------------------------------------------------------------------------------------------- TipTap conversion
export interface TipTapNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: TipTapNode[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
}

/** A colour as a CSS string for the editor (inks resolve through env). */
function editorColour(c: Colour, env: RenderEnv): string {
  return colourOf(env, c);
}

export function deltaToDoc(delta: Delta, block: BlockFormat, env: RenderEnv): TipTapNode {
  const align = block.align ?? 'left';
  const content: TipTapNode[] = paragraphs(delta).map((segs) => ({
    type: 'paragraph',
    attrs: { textAlign: align },
    content: segs.map((s) => {
      const marks: NonNullable<TipTapNode['marks']> = [];
      if (s.attrs.bold) marks.push({ type: 'bold' });
      if (s.attrs.italic) marks.push({ type: 'italic' });
      if (s.attrs.underline) marks.push({ type: 'underline' });
      if (s.attrs.strike) marks.push({ type: 'strike' });
      if (s.attrs.highlight)
        marks.push({ type: 'highlight', attrs: { color: editorColour(s.attrs.highlight, env) } });
      const ts: Record<string, unknown> = {};
      if (s.attrs.color) ts.color = editorColour(s.attrs.color, env);
      if (s.attrs.size_mult) ts.fontSize = `${s.attrs.size_mult}em`;
      else if (s.attrs.size_step) ts.fontSize = `${SIZE_STEP_FACTOR[s.attrs.size_step] ?? 1}em`;
      if (s.attrs.font) ts.fontFamily = FONT_STACK[s.attrs.font]?.split(',')[0]?.replace(/'/g, '');
      if (s.attrs.case) ts.textTransform = s.attrs.case === 'upper' ? 'uppercase' : 'lowercase';
      if (Object.keys(ts).length) marks.push({ type: 'textStyle', attrs: ts });
      return {
        type: 'text',
        text: s.text,
        ...(marks.length ? { marks } : {}),
      } satisfies TipTapNode;
    }),
  }));
  return {
    type: 'doc',
    content: content.map((p) => (p.content?.length ? p : { type: 'paragraph', attrs: p.attrs })),
  };
}

const FONT_BY_NAME: Record<string, DeltaRun['font']> = {
  newsreader: 'serif',
  georgia: 'serif',
  inter: 'sans',
  fraunces: 'display',
  'jetbrains mono': 'mono',
};

/** Back to delta. `baseSizePx` turns FormatBar's px sizes into size steps; `toColour` maps CSS colours to stored colours. */
export function docToDelta(
  doc: TipTapNode,
  baseSizePx: number,
  toColour: (css: string) => Colour,
): { delta: Delta; align: BlockFormat['align'] | undefined } {
  let text = '';
  const runs: DeltaRun[] = [];
  let align: BlockFormat['align'] | undefined;
  (doc.content ?? []).forEach((p, pi) => {
    if (pi > 0) text += '\n';
    if (pi === 0 && typeof p.attrs?.textAlign === 'string')
      align = p.attrs.textAlign as BlockFormat['align'];
    const heading = p.type === 'heading' ? Number(p.attrs?.level ?? 1) : 0;
    const quote = p.type === 'blockquote';
    for (const node of p.content ?? []) {
      if (node.type !== 'text' || !node.text) continue;
      const start = text.length;
      text += node.text;
      const run: DeltaRun = { start, end: text.length };
      if (heading) {
        run.bold = true;
        run.size_step = heading === 1 ? 2 : heading === 2 ? 1 : 0;
      }
      if (quote) run.italic = true;
      for (const m of node.marks ?? []) {
        if (m.type === 'bold') run.bold = true;
        else if (m.type === 'italic') run.italic = true;
        else if (m.type === 'underline') run.underline = true;
        else if (m.type === 'strike') run.strike = true;
        else if (m.type === 'highlight' && typeof m.attrs?.color === 'string')
          run.highlight = toColour(m.attrs.color);
        else if (m.type === 'textStyle') {
          const a = m.attrs ?? {};
          if (typeof a.color === 'string' && a.color) run.color = toColour(a.color);
          if (typeof a.fontSize === 'string' && a.fontSize) {
            const n = Number.parseFloat(a.fontSize);
            const factor = a.fontSize.endsWith('em') ? n : n / baseSizePx;
            // A size that is one of the old steps stays a step (so a saved zine is not rewritten); any other is exact.
            const exact = Math.round(factor * 100000) / 100000;
            const step = stepFromFactor(exact);
            if (Math.abs(exact - 1) < 1e-5) delete run.size_step;
            else if (Math.abs((SIZE_STEP_FACTOR[step] ?? 1) - exact) < 1e-5) run.size_step = step;
            else {
              delete run.size_step;
              run.size_mult = exact;
            }
          }
          if (typeof a.fontFamily === 'string' && a.fontFamily) {
            const f =
              FONT_BY_NAME[a.fontFamily.split(',')[0]!.replace(/['"]/g, '').trim().toLowerCase()];
            if (f) run.font = f;
          }
          if (a.textTransform === 'uppercase') run.case = 'upper';
          if (a.textTransform === 'lowercase') run.case = 'lower';
        }
      }
      if (Object.keys(run).length > 2) runs.push(run);
    }
  });
  return { delta: { text, runs: mergeRuns(runs) }, align };
}

function sameAttrs(a: DeltaRun, b: DeltaRun): boolean {
  const strip = (r: DeltaRun) =>
    JSON.stringify(
      Object.entries(r)
        .filter(([k]) => k !== 'start' && k !== 'end')
        .sort(),
    );
  return strip(a) === strip(b);
}
export function mergeRuns(runs: DeltaRun[]): DeltaRun[] {
  const out: DeltaRun[] = [];
  for (const r of runs) {
    const last = out[out.length - 1];
    if (last && last.end === r.start && sameAttrs(last, r)) last.end = r.end;
    else out.push({ ...r });
  }
  return out;
}

export function deltaPlain(delta: Delta): string {
  return delta.text;
}
export function colourIsInk(c: Colour | null | undefined): boolean {
  return isInk(c);
}
export type { ReactNode };
