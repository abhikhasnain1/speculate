import type { CSSProperties } from 'react';
import { FONT_STACK, attrsOfRun, stepToPx } from '../lib/runs';
import type { RunAttrs } from '../lib/runs';
import type { EngineRun } from '../api';
import { highlightStyle } from './ink';

/** Inline CSS for one format run. A highlight switches the text to a contrasting ink (both themes). */
export function runStyle(
  run: EngineRun | RunAttrs,
  blockSize = 18,
  /** A zine frame: the size step is em of the frame's own text (the same ratio as in Compose), not absolute px. */
  relative = false,
): CSSProperties {
  const a: RunAttrs = 'start' in run ? attrsOfRun(run as EngineRun) : (run as RunAttrs);
  const css: CSSProperties = {};
  if (a.bold) css.fontWeight = 700;
  if (a.italic) css.fontStyle = 'italic';
  const deco: string[] = [];
  if (a.underline) deco.push('underline');
  if (a.strike) deco.push('line-through');
  if (deco.length) css.textDecoration = deco.join(' ');
  if (a.color) css.color = a.color;
  if (a.highlight) {
    const h = highlightStyle(a.highlight);
    css.backgroundColor = h.backgroundColor;
    css.color = h.color;
  }
  if (a.case) css.textTransform = a.case === 'upper' ? 'uppercase' : 'lowercase';
  if (a.size_step) {
    const px = stepToPx(a.size_step, blockSize);
    css.fontSize = relative ? `${Math.round((px / blockSize) * 10000) / 10000}em` : `${px}px`;
  }
  if (a.font) css.fontFamily = FONT_STACK[a.font];
  return css;
}
