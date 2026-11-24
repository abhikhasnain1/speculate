import { markerRadius } from '../lib/markers';
import { markerTextColour } from '../lib/palette';
import { DEFAULT_APPEARANCE, type MarkerShape } from '../lib/appearance';
import { useObserveStore } from '../store';

/** A circle as a path, so a marker group keeps exactly one <circle> (its body) for tests and for assistive tooling. */
export function circlePath(cx: number, cy: number, r: number): string {
  return `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
}

/**
 * How far a shape reaches from its centre, as a share of the marker radius: a square, a diamond and a triangle are
 * drawn a little larger than a circle so the number still fits inside.
 */
const REACH: Record<MarkerShape, number> = {
  circle: 1,
  ring: 1,
  hexagon: 1.08,
  square: 0.95,
  diamond: 1.22,
  triangle: 1.3,
};

/** The outline of a marker shape of radius `r` centred on (x, y), as a closed path. */
export function shapePath(shape: MarkerShape, x: number, y: number, r: number): string {
  const k = r * REACH[shape];
  const poly = (pts: [number, number][]) =>
    `M${pts.map(([px, py]) => `${+(x + px).toFixed(2)} ${+(y + py).toFixed(2)}`).join('L')}Z`;
  switch (shape) {
    case 'square':
      return poly([
        [-k, -k],
        [k, -k],
        [k, k],
        [-k, k],
      ]);
    case 'diamond':
      return poly([
        [0, -k],
        [k, 0],
        [0, k],
        [-k, 0],
      ]);
    case 'triangle':
      // Pointing up, centred on its middle so the number sits in the wide part.
      return poly([
        [0, -k * 0.95],
        [k * 0.95, k * 0.7],
        [-k * 0.95, k * 0.7],
      ]);
    case 'hexagon':
      return poly(
        [0, 1, 2, 3, 4, 5].map((i) => [
          k * Math.cos((Math.PI / 3) * i + Math.PI / 6),
          k * Math.sin((Math.PI / 3) * i + Math.PI / 6),
        ]),
      );
    default:
      return circlePath(x, y, k);
  }
}

export interface ResultMarkerProps {
  x: number;
  y: number;
  rank: number;
  /** How many results there are (sizes the marker). */
  total: number;
  /** Fill: the rank colour, or the source's ink. */
  fill: string;
  /** Whether the rank number is drawn (a marker under a better one, or a long list, is a plain dot). */
  numbered: boolean;
  /** Overrides the chosen marker shape (the Map appearance preview). */
  shape?: MarkerShape;
}

/**
 * One result marker, shared by the 3D overlay and the 2D chart. A surface-coloured gap ring keeps overlapping markers
 * apart, an ink ring keeps every fill visible against the page in both themes, and the number takes whichever of black
 * and white reads better on its own fill (never under 4.5:1; a unit test computes every pair). The shape is the one
 * chosen in Map appearance; the "ring" shape is hollow, so its number is drawn in the ink colour on the surface.
 */
export function ResultMarker({
  x,
  y,
  rank,
  total,
  fill,
  numbered,
  shape: forced,
}: ResultMarkerProps) {
  const chosen = useObserveStore((s) => s.appearance.shape) ?? DEFAULT_APPEARANCE.shape;
  const shape = forced ?? chosen;
  const r = markerRadius(rank, total, numbered);
  const hollow = shape === 'ring' && numbered;
  // A plain dot is always a solid disc: it is too small to carry a shape.
  const drawn: MarkerShape = numbered ? shape : 'circle';
  return (
    <>
      <path d={shapePath(drawn, x, y, r + 2.25)} className="sp-obs-rmark__gap" />
      {drawn === 'circle' ? (
        <circle cx={x} cy={y} r={r} fill={fill} className="sp-obs-rmark__body" />
      ) : (
        <path
          d={shapePath(drawn, x, y, hollow ? r - 1 : r)}
          fill={hollow ? 'var(--sheet)' : fill}
          stroke={hollow ? fill : undefined}
          strokeWidth={hollow ? 3.5 : undefined}
          className="sp-obs-rmark__body"
          data-shape={drawn}
        />
      )}
      {numbered ? (
        <text
          x={x}
          y={y + (drawn === 'triangle' ? 2 : 0)}
          dy="0.35em"
          textAnchor="middle"
          fill={hollow ? 'var(--ink)' : markerTextColour(fill)}
          className="sp-obs-rmark__n"
          data-wide={rank >= 10 ? 'true' : undefined}
        >
          {rank}
        </text>
      ) : null}
    </>
  );
}

/**
 * The hover and selection rings: the selected one is thick, focus-coloured and has four ticks, the hovered one is a thin
 * ink ring, so the two differ in shape and weight, not only in colour.
 */
export function StateRing({
  x,
  y,
  r,
  kind,
  sample = false,
}: {
  x: number;
  y: number;
  r: number;
  kind: 'hover' | 'selected';
  /** A legend sample: same look, its own class names, so the map's own rings stay the only `.sp-obs-selring`. */
  sample?: boolean;
}) {
  const k = sample ? 'sample' : '';
  if (kind === 'hover')
    return (
      <path
        d={circlePath(x, y, r + 4.5)}
        className={sample ? 'sp-obs-samplehover' : 'sp-obs-hoverring'}
        data-testid={sample ? undefined : 'hover-ring'}
      />
    );
  const o = r + 5.5;
  return (
    <g data-testid={sample ? undefined : 'select-mark'}>
      <path d={circlePath(x, y, o)} className={k ? 'sp-obs-samplehalo' : 'sp-obs-selhalo'} />
      <circle cx={x} cy={y} r={o} className={k ? 'sp-obs-samplering' : 'sp-obs-selring'} />
      <path
        className={k ? 'sp-obs-sampleticks' : 'sp-obs-selticks'}
        d={`M${x} ${y - o - 3}v6M${x} ${y + o - 3}v6M${x - o - 3} ${y}h6M${x + o - 3} ${y}h6`}
      />
    </g>
  );
}
