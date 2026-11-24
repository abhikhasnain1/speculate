// A press on the sheet is a click (swap the word) or a drag (select a stretch). One rule decides, so a click never
// becomes a drag because the hand moved a little, and a drag never becomes a swap.

/** Pixels the pointer may travel between press and release and still be a click. */
export const DRAG_THRESHOLD_PX = 5;

export interface Point {
  x: number;
  y: number;
}

/** How far apart two points are, in pixels. */
export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * 'click' when the pointer stayed within the threshold of where it went down, 'drag' once it travelled further. A
 * press with no known start (the button went down outside the sheet) is not a gesture of the sheet's: 'click'.
 */
export function classifyGesture(
  down: Point | null,
  up: Point,
  threshold: number = DRAG_THRESHOLD_PX,
): 'click' | 'drag' {
  if (!down) return 'click';
  return distance(down, up) > threshold ? 'drag' : 'click';
}
