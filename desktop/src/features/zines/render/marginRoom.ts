// Room for margin citation numbers and marginal ticks inside a frame's own box (R12 D4). Compose draws them in the page
// margin outside the text; a zine frame clips what lies outside its box and prints only the box, so the frame keeps a
// strip of its own for them instead. The strip is padding on the flow, in em of the frame's text, so the text column
// narrows by that much and the fit routine (which measures the flow) accounts for it.
import type { CSSProperties } from 'react';

/** Widths of the two widgets in Compose's px, at Compose's block size (effects.css: .fx-margin 28px, .fx-tick 14px, plus a gap). */
const MARGIN_PX = 36;
const TICK_PX = 16;

interface MarksLike {
  style: string;
  citations?: string;
}

/** The strip each side needs, in em of the frame's text (0 when nothing is drawn there). */
export function marginRoomEm(
  marks: MarksLike,
  composeSize: number,
  hasMarks: boolean,
): { left: number; right: number } {
  if (!hasMarks || !(composeSize > 0)) return { left: 0, right: 0 };
  const em = (px: number) => Math.round((px / composeSize) * 1000) / 1000;
  if (marks.style === 'marginal_tick') return { left: em(TICK_PX), right: 0 };
  if ((marks.style === 'cite_sup' || marks.style === 'cite_sub') && marks.citations === 'margin')
    return { left: 0, right: em(MARGIN_PX) };
  return { left: 0, right: 0 };
}

/** The flow's style and class for that room (empty when there is none). */
export function marginRoomFlow(room: { left: number; right: number }): {
  style: CSSProperties;
  className: string;
} {
  if (!room.left && !room.right) return { style: {}, className: '' };
  return {
    style: {
      position: 'relative',
      boxSizing: 'border-box',
      ...(room.left ? { paddingLeft: `${room.left}em` } : null),
      ...(room.right ? { paddingRight: `${room.right}em` } : null),
    },
    className: 'zf-roomy',
  };
}
