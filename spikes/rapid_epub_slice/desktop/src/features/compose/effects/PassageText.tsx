import { Fragment } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { passageParts } from './parts';
import type { PassageHighlight } from './parts';
import type { PassageEffect, RenderContext } from './types';
import { LIGHT_CONTEXT } from './types';
import './effects.css';

export interface PassageTextProps {
  text: string;
  /** Highlights (offsets into `text`). Overlaps are resolved by priority: focus, source, trail, lemma and pattern, hover. */
  highlights: readonly PassageHighlight[];
  effect: PassageEffect;
  /** Zine frames: px settings in em of the frame's own text, relative to this Compose block size. */
  emBase?: number;
  context?: RenderContext;
  className?: string;
  style?: CSSProperties;
}

const PRIORITY = { focus: 0, source: 1, trail: 2, lemma: 3, pattern: 3, hover: 4 } as const;

/** Passage text with its source words marked in the chosen passage theme. Pure. */
export function PassageText({
  text,
  highlights,
  effect,
  emBase,
  context = LIGHT_CONTEXT,
  className,
  style,
}: PassageTextProps) {
  const valid = highlights
    .filter((h) => h.start >= 0 && h.end <= text.length && h.end > h.start)
    .sort((a, b) => a.start - b.start || PRIORITY[a.kind] - PRIORITY[b.kind]);
  const out: ReactNode[] = [];
  let at = 0;
  for (const h of valid) {
    if (h.start < at) continue; // lower-priority overlap
    if (h.start > at) out.push(<Fragment key={`t${at}`}>{text.slice(at, h.start)}</Fragment>);
    const parts = passageParts(h, effect, context, emBase);
    out.push(
      <Fragment key={`h${h.start}`}>
        <span
          className={parts.className}
          style={parts.vars as CSSProperties}
          data-start={h.start}
          data-kind={h.kind}
        >
          {text.slice(h.start, h.end)}
        </span>
        {parts.cite ? (
          <sup className="fx-cite fx-cite--passage" aria-hidden="true">
            {parts.cite}
          </sup>
        ) : null}
      </Fragment>,
    );
    at = h.end;
  }
  if (at < text.length) out.push(<Fragment key={`t${at}`}>{text.slice(at)}</Fragment>);
  return (
    <span
      className={['fx-scope', className].filter(Boolean).join(' ')}
      style={emBase ? ({ '--fx-px': `calc(1em / ${emBase})`, ...style } as CSSProperties) : style}
    >
      {out}
    </span>
  );
}
