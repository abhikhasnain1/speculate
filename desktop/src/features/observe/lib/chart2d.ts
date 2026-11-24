/** Text and scale helpers for the 2D chart (pure, so the wording rules are testable). */

import { axisValueTitle } from './format';

/** A label shortened to fit a narrow tick column. */
export function shortLabel(text: string, maxChars: number): string {
  const t = text.trim();
  return t.length > maxChars ? `${t.slice(0, Math.max(maxChars - 1, 1)).trimEnd()}…` : t;
}

export interface AxisPoles {
  negative: string;
  positive: string;
}

/**
 * True when an axis query ranked its results toward the negative pole. `values` are the hits' axis positions in rank
 * order (rank 1 first): the sign of the first against the last says which pole the ranking runs toward.
 */
export function rankedTowardNegative(values: readonly number[]): boolean {
  if (values.length < 2) return false;
  return values[0]! < values[values.length - 1]!;
}

/**
 * Same question for a list of hits. With "per source" the list is each source's results one after the other, so
 * comparing its first and last hit would compare two different sources: each source votes with its own first and last.
 */
export function hitsRankedTowardNegative(
  hits: readonly { source_id: string; score: number; axis_value?: number | null }[],
): boolean {
  const bySource = new Map<string, number[]>();
  for (const h of hits) {
    const v = h.axis_value !== undefined && h.axis_value !== null ? h.axis_value : h.score;
    const list = bySource.get(h.source_id) ?? [];
    list.push(v);
    bySource.set(h.source_id, list);
  }
  let towardNegative = 0;
  for (const vs of bySource.values())
    towardNegative += vs.length < 2 ? 0 : vs[vs.length - 1]! - vs[0]!;
  return towardNegative > 0;
}

/** The two poles from the bottom of the vertical scale to the top: the end the results are ranked toward is on top. */
function bottomToTop(axis: AxisPoles, flip: boolean): [string, string] {
  return flip ? [axis.positive, axis.negative] : [axis.negative, axis.positive];
}

/**
 * Caption for the vertical scale: "Score", or for an axis query the two ends (bottom to top) it measures along.
 * `flip` is true when the results are ranked toward the negative pole, which then goes on top.
 */
export function scaleCaption(axis: AxisPoles | null | undefined, flip = false): string {
  if (!axis) return 'Score';
  const [bottom, top] = bottomToTop(axis, flip);
  return `${bottom} → ${top}`;
}

/** Plain sentence for screen readers: what the up direction means. */
export function heightMeaning(axis: AxisPoles | null | undefined, flip = false): string {
  if (!axis) return 'higher is a better match';
  const [bottom, top] = bottomToTop(axis, flip);
  return `higher is closer to ${top}, lower is closer to ${bottom}`;
}

export interface Tick {
  /** 0 = bottom of the lane, 1 = top. */
  at: number;
  label: string;
  /** The raw number, for a tooltip (axis queries only). */
  title?: string;
}

/**
 * The vertical ticks of one lane: the real values at the bottom, middle and top of the axis. When `flip` is set the
 * plotted values are the negated positions, so the labels are negated back to the real ones. For an axis query the
 * labels are in words ("95% calm", "midway") and the number moves to the tooltip.
 */
export function scaleTicks(lo: number, hi: number, flip = false, axis?: AxisPoles | null): Tick[] {
  const real = (plotted: number) => (flip ? -plotted : plotted);
  const fmt = (plotted: number) => {
    const v = real(plotted);
    if (axis) return tickWords(v, axis);
    const text = Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2);
    return /^-0(.0+)?$/.test(text) ? text.slice(1) : text;
  };
  const tick = (at: number, plotted: number): Tick =>
    axis
      ? { at, label: fmt(plotted), title: axisValueTitle(real(plotted)) }
      : { at, label: fmt(plotted) };
  return [tick(1, hi), tick(0.5, (lo + hi) / 2), tick(0, lo)];
}

/** A short scale label for an axis value: "95% calm", or "midway". */
export function tickWords(value: number, axis: AxisPoles): string {
  const pct = Math.min(Math.round(Math.abs(value) * 100), 100);
  if (pct === 0) return 'midway';
  return `${pct}% ${shortLabel(value < 0 ? axis.negative : axis.positive, 8)}`;
}

export interface PositionTick {
  /** 0..1 along the source. */
  pos: number;
  label: string;
}

const POSITION_STEPS = [0.5, 0.25, 0.1, 0.05, 0.025, 0.01, 0.005, 0.0025, 0.001];

/** The ticks along the source: 0%, 25% ... 100% when the whole source is in view, finer steps as the chart zooms in. */
export function positionTicks(pan: number, zoom: number): PositionTick[] {
  const span = 1 / Math.max(zoom, 1);
  const step =
    POSITION_STEPS.find((s) => span / s >= 3.5) ?? POSITION_STEPS[POSITION_STEPS.length - 1]!;
  const out: PositionTick[] = [];
  const from = Math.ceil((pan - 1e-9) / step);
  for (let k = from; k * step <= pan + span + 1e-9 && k * step <= 1 + 1e-9; k++) {
    const pos = Math.round(k * step * 10000) / 10000;
    const pct = pos * 100;
    out.push({
      pos,
      label: `${Number.isInteger(pct) ? pct : pct.toFixed(1).replace(/\.0$/, '')}%`,
    });
  }
  return out;
}
