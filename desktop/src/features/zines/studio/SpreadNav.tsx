// Previous / next arrows beside the spread, and where you are ("Pages 2–3 of 8"). They turn whole spreads, are disabled
// at the first and last, and keep up with the spread as it is zoomed and panned (never under the tool palette).
import type { CSSProperties } from 'react';
import { useDoc } from '../store';
import { neighbour, positionLabel } from '../pageTurn';
import './stage.css';

const LEFT_MIN = 68; // clear of the tool palette
const RIGHT_GAP = 8;
const BTN = 40;

const Chevron = ({ dir }: { dir: 'left' | 'right' }) => (
  <svg
    viewBox="0 0 20 20"
    aria-hidden="true"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d={dir === 'left' ? 'M12.5 4.5 7 10l5.5 5.5' : 'M7.5 4.5 13 10l-5.5 5.5'} />
  </svg>
);

export function SpreadNav({
  rect,
  size,
}: {
  /** The spread on the desk, in canvas pixels. */
  rect: { left: number; top: number; width: number; height: number };
  size: { w: number; h: number };
}) {
  const count = useDoc((s) => s.pages.length);
  const index = useDoc((s) => s.pageIndex);
  if (count < 2) return null;
  const prev = neighbour(index, count, 'prev');
  const next = neighbour(index, count, 'next');
  const midY = Math.min(size.h - 70, Math.max(70, rect.top + rect.height / 2)) - BTN / 2;
  const leftX = Math.max(LEFT_MIN, rect.left - BTN - RIGHT_GAP);
  const rightX = Math.min(size.w - BTN - RIGHT_GAP, rect.left + rect.width + RIGHT_GAP);
  const go = (to: number | null) => to !== null && useDoc.getState().setPage(to);
  const pos = (x: number): CSSProperties => ({ left: x, top: midY });
  return (
    <>
      <button
        type="button"
        className="zsn-btn studio-float"
        style={pos(leftX)}
        aria-label="Previous pages"
        title={prev === null ? 'This is the first page' : 'Previous pages'}
        disabled={prev === null}
        data-testid="spread-prev"
        data-no-select=""
        onClick={() => go(prev)}
      >
        <Chevron dir="left" />
      </button>
      <button
        type="button"
        className="zsn-btn studio-float"
        style={pos(rightX)}
        aria-label="Next pages"
        title={next === null ? 'This is the last page' : 'Next pages'}
        disabled={next === null}
        data-testid="spread-next"
        data-no-select=""
        onClick={() => go(next)}
      >
        <Chevron dir="right" />
      </button>
      <div
        className="zsn-pos"
        role="status"
        aria-live="polite"
        data-testid="spread-position"
        data-no-select=""
      >
        {positionLabel(index, count)}
      </div>
    </>
  );
}
