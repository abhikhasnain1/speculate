import { Fragment, useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { EngineRun } from '../api';
import { attrsOfRun } from '../lib/runs';
import type { Span } from '../lib/runs';
import { effectScopeStyle, markParts } from './parts';
import { useCitationMargins } from './citationMargins';
import type { MarkParts } from './parts';
import { runStyle } from './runStyle';
import { InkFilters } from './InkFilters';
import type { MarkEffect, MarkLike, RenderContext, TextEffect } from './types';
import { LIGHT_CONTEXT, TEXT_DEFAULTS } from './types';
import './effects.css';

export interface MarkedTextProps {
  /** The text to draw. Mark and run offsets are relative to `base`. */
  text: string;
  /** Changed words. Must be sorted and disjoint. */
  marks: readonly MarkLike[];
  effect: MarkEffect;
  /** Word spacing, weight and the other text settings of the effects (defaults when left out). */
  textEffect?: TextEffect;
  /** Format runs (the engine's `format.runs`). */
  runs?: readonly EngineRun[];
  /** Engine offset of `text[0]`. */
  base?: number;
  /** Block font size in px, for run size steps. */
  blockSize?: number;
  /**
   * Zine frames: draw every px-valued setting of the effect (offsets, thickness, blur, radius, run size steps) in em of
   * the frame's own text, relative to this Compose block size, so the effect keeps Compose's proportions at any size.
   * Left out (Compose), settings are plain px at the block size.
   */
  emBase?: number;
  context?: RenderContext;
  className?: string;
  style?: CSSProperties;
  /** Include the SVG filters (otherwise render <InkFilters /> once in the host). */
  withFilters?: boolean;
  /** Show the original word as a native tooltip. Off for print. */
  titles?: boolean;
  /**
   * Draw the word and nothing around it: no struck ghost above, no margin tick, no citation number after the word and no
   * number in the margin. For a row that already says the number and the original word (the Context frame).
   */
  bare?: boolean;
  /**
   * Draw every line of the text as its own paragraph (a block), as the Compose sheet does, so the paragraph spacing and
   * the first-line indent of the text settings apply. Off: the text is one pre-wrapped run (a passage card, a preview).
   */
  paragraphs?: boolean;
  onMarkEnter?: (mark: MarkLike, el: HTMLElement) => void;
  onMarkLeave?: (mark: MarkLike) => void;
}

/** A line with nothing but whitespace (or nothing) is a blank line: a stanza break, one line high and no spacing of its own. */
export function isBlankLine(line: string): boolean {
  return line.trim() === '';
}

function Parts({ parts, vars }: { parts: MarkParts; vars: CSSProperties }) {
  return (
    <>
      {parts.ghost !== undefined ? (
        <span className="fx-ghost-anchor" aria-hidden="true" style={vars}>
          <span className="fx-ghost">{parts.ghost}</span>
        </span>
      ) : null}
      {parts.tick ? (
        <span className="fx-anchor" aria-hidden="true" style={vars}>
          <span className="fx-tick" />
        </span>
      ) : null}
    </>
  );
}

function Runs({
  text,
  from,
  spans,
  blockSize,
  relative,
}: {
  text: string;
  from: number;
  spans: readonly Span[];
  blockSize: number;
  relative: boolean;
}): ReactNode {
  const end = from + text.length;
  const nodes: ReactNode[] = [];
  let at = from;
  for (const s of spans) {
    if (s.end <= at || s.start >= end) continue;
    const a = Math.max(s.start, at);
    const b = Math.min(s.end, end);
    if (a > at) nodes.push(<Fragment key={`p${at}`}>{text.slice(at - from, a - from)}</Fragment>);
    nodes.push(
      <span key={`r${a}`} style={runStyle(s.attrs, blockSize, relative)}>
        {text.slice(a - from, b - from)}
      </span>,
    );
    at = b;
  }
  if (at < end) nodes.push(<Fragment key={`p${at}`}>{text.slice(at - from)}</Fragment>);
  return nodes;
}

/**
 * Text with changed words drawn in the chosen effect. Pure: props in, DOM out, no API calls and no canvas, so it
 * prints. Zine composition frames use this directly.
 */
export function MarkedText({
  text,
  marks,
  effect,
  textEffect: textFx = TEXT_DEFAULTS,
  runs = [],
  base = 0,
  blockSize = 18,
  emBase,
  context = LIGHT_CONTEXT,
  className,
  style,
  withFilters,
  titles = true,
  bare = false,
  paragraphs = false,
  onMarkEnter,
  onMarkLeave,
}: MarkedTextProps) {
  const root = useRef<HTMLSpanElement>(null);
  const cites =
    !bare &&
    (effect.style === 'cite_sup' || effect.style === 'cite_sub') &&
    effect.citations === 'margin';
  useCitationMargins(root, cites, [text, marks, effect]);
  const spans: Span[] = [];
  for (const r of runs) {
    const attrs = attrsOfRun(r);
    if (Object.keys(attrs).length) spans.push({ start: r.start, end: r.end, attrs });
  }
  const sorted = [...marks].sort((a, b) => a.start - b.start);
  /** The text from `lo` to `hi` (engine offsets) with its marks and runs drawn. */
  const range = (lo: number, hi: number, k: string): ReactNode[] => {
    const out: ReactNode[] = [];
    let at = lo;
    for (const m of sorted) {
      if (m.start < at || m.end > hi || m.end <= m.start) continue;
      if (m.start > at)
        out.push(
          <Runs
            key={`${k}t${at}`}
            text={text.slice(at - base, m.start - base)}
            from={at}
            spans={spans}
            blockSize={blockSize}
            relative={Boolean(emBase)}
          />,
        );
      const parts = markParts(m, effect, context, emBase);
      const vars = parts.vars as CSSProperties;
      out.push(
        <Fragment key={`${k}m${m.start}`}>
          {bare ? null : <Parts parts={parts} vars={vars} />}
          <span
            className={parts.className}
            style={vars}
            title={titles ? `was “${m.original}”` : undefined}
            {...parts.data}
            onMouseEnter={onMarkEnter ? (e) => onMarkEnter(m, e.currentTarget) : undefined}
            onMouseLeave={onMarkLeave ? () => onMarkLeave(m) : undefined}
          >
            <Runs
              text={text.slice(m.start - base, m.end - base)}
              from={m.start}
              spans={spans}
              blockSize={blockSize}
              relative={Boolean(emBase)}
            />
          </span>
          {parts.cite && !bare ? (
            <span className="fx-after" aria-hidden="true" style={vars}>
              {parts.cite.sub ? (
                <sub className="fx-cite">{parts.cite.text}</sub>
              ) : (
                <sup className="fx-cite">{parts.cite.text}</sup>
              )}
              {parts.margin ? (
                <span className="fx-anchor">
                  <span className="fx-margin">{parts.margin}</span>
                </span>
              ) : null}
            </span>
          ) : null}
        </Fragment>,
      );
      at = m.end;
    }
    if (at < hi)
      out.push(
        <Runs
          key={`${k}t${at}`}
          text={text.slice(at - base, hi - base)}
          from={at}
          spans={spans}
          blockSize={blockSize}
          relative={Boolean(emBase)}
        />,
      );
    return out;
  };
  let out: ReactNode[];
  if (paragraphs) {
    // One block per line, as the Compose sheet has one paragraph per line: the line break itself is the block edge.
    out = [];
    const rx = /\r\n|\n|\r/g;
    let from = 0;
    let i = 0;
    for (let m = rx.exec(text); ; m = rx.exec(text)) {
      const to = m ? m.index : text.length;
      out.push(
        <span
          key={`l${i}`}
          className={isBlankLine(text.slice(from, to)) ? 'fx-para fx-para--blank' : 'fx-para'}
          // where this line starts and how long it is in the engine's text: the line breaks are not drawn, so a measure
          // that counts the drawn characters (the Context frame's rows) needs this to find a character by its offset
          data-at={base + from}
          data-len={to - from}
        >
          {range(base + from, base + to, `l${i}`)}
        </span>,
      );
      i += 1;
      if (!m) break;
      from = m.index + m[0].length;
    }
  } else out = range(base, base + text.length, '');
  return (
    <span
      ref={root}
      className={['fx-scope', className].filter(Boolean).join(' ')}
      style={{
        ...effectScopeStyle({ marks: effect, text: textFx }, emBase ?? blockSize),
        ...(emBase ? { '--fx-px': `calc(1em / ${emBase})` } : null),
        ...style,
      }}
    >
      {withFilters ? <InkFilters /> : null}
      {out}
    </span>
  );
}

/** The footnote list for the "Notes" citation placement: index, replaced word, new word. */
export function CitationNotes({
  marks,
  className,
}: {
  marks: readonly MarkLike[];
  className?: string;
}) {
  const sorted = [...marks].sort((a, b) => a.index - b.index);
  if (sorted.length === 0) return null;
  return (
    <ol className={['fx-notes', className].filter(Boolean).join(' ')} aria-label="Notes">
      {sorted.map((m) => (
        <li key={m.index} value={m.index + 1}>
          <span className="fx-notes__was">{m.original}</span>
          <span aria-hidden="true"> → </span>
          <span className="fx-notes__now">{m.current}</span>
          {m.source ? <span className="fx-notes__src"> · {m.source}</span> : null}
        </li>
      ))}
    </ol>
  );
}
