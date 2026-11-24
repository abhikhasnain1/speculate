// Everything drawn over a page that is not content: trim, bleed, safe area, fold/cut lines, margins, guides and the
// pink snapping feedback. Positions are millimetres inside the page element.
import { create } from 'zustand';
import type { ZineFormat } from '../model';
import { COVER_CELL_PAGE, foldEdges } from './foldEdges';
import type { GapMark, SizeMark, SnapLine } from '../snap';

import { PX_PER_MM } from '../units';
export { PX_PER_MM };
export const HOUSE_MARGINS_U = { left: 8, right: 8, top: 9, bottom: 10 };

export function houseMargins(pageW: number) {
  const u = pageW / 100;
  return {
    left: HOUSE_MARGINS_U.left * u,
    right: HOUSE_MARGINS_U.right * u,
    top: HOUSE_MARGINS_U.top * u,
    bottom: HOUSE_MARGINS_U.bottom * u,
  };
}

export interface SnapUi {
  pageIndex: number;
  lines: SnapLine[];
  gaps: GapMark[];
  sizes: SizeMark[];
  set: (v: Partial<Omit<SnapUi, 'set' | 'clear'>>) => void;
  clear: () => void;
}
export const useSnapUi = create<SnapUi>((set) => ({
  pageIndex: -1,
  lines: [],
  gaps: [],
  sizes: [],
  set: (v) => set(v),
  clear: () => set({ pageIndex: -1, lines: [], gaps: [], sizes: [] }),
}));

interface PageOverlaysProps {
  pageIndex: number;
  w: number;
  h: number;
  format: ZineFormat;
  overlays: { trim: boolean; bleed: boolean; safe: boolean; fold: boolean; guides: boolean };
  guides: { x: number[]; y: number[] };
  zoom: number;
  onGuideDown?: (axis: 'x' | 'y', index: number, e: React.PointerEvent) => void;
}

const BLEED_MM = 3;
const SAFE_MM = 5;

export function PageOverlays({
  pageIndex,
  w,
  h,
  format,
  overlays,
  guides,
  zoom,
  onGuideDown,
}: PageOverlaysProps) {
  const m = houseMargins(w);
  const hair = 1 / (zoom * PX_PER_MM); // one screen pixel in mm
  const snap = useSnapUi();
  const mine = snap.pageIndex === pageIndex;
  const edges = overlays.fold && format !== 'reader' ? foldEdges(format, pageIndex) : null;
  return (
    <div className="studio-overlay" aria-hidden="true">
      {overlays.trim ? <div className="ov-trim" style={{ outlineWidth: `${hair}mm` }} /> : null}
      {overlays.bleed ? (
        <div
          className="ov-bleed"
          style={{
            left: `${-BLEED_MM}mm`,
            top: `${-BLEED_MM}mm`,
            width: `${w + 2 * BLEED_MM}mm`,
            height: `${h + 2 * BLEED_MM}mm`,
            borderWidth: `${hair}mm`,
          }}
        />
      ) : null}
      {overlays.safe ? (
        <div
          className="ov-safe"
          style={{
            left: `${SAFE_MM}mm`,
            top: `${SAFE_MM}mm`,
            right: `${SAFE_MM}mm`,
            bottom: `${SAFE_MM}mm`,
            borderWidth: `${hair}mm`,
          }}
        />
      ) : null}
      {overlays.safe ? (
        <div
          className="ov-margin"
          style={{
            left: `${m.left}mm`,
            top: `${m.top}mm`,
            right: `${m.right}mm`,
            bottom: `${m.bottom}mm`,
            borderWidth: `${hair}mm`,
          }}
        />
      ) : null}
      {edges
        ? edges.map((e) => (
            <div
              key={e.side}
              className={`ov-fold ov-fold--${e.kind} ov-fold--${e.side}`}
              style={{ borderWidth: `${hair * 1.5}mm` }}
              title={e.kind === 'cut' ? 'Cut here' : 'Fold here'}
            />
          ))
        : null}
      {overlays.guides
        ? (['x', 'y'] as const).flatMap((axis) =>
            guides[axis].map((g, i) => (
              <div
                key={`${axis}${i}`}
                className={`ov-guide ov-guide--${axis}`}
                style={
                  axis === 'x'
                    ? { left: `${g * w}mm`, width: `${hair}mm` }
                    : { top: `${g * h}mm`, height: `${hair}mm` }
                }
                data-guide={`${axis}:${i}`}
              >
                {onGuideDown ? (
                  <span
                    className="ov-guide__hit"
                    style={
                      axis === 'x'
                        ? { width: `${6 / (zoom * PX_PER_MM)}mm` }
                        : { height: `${6 / (zoom * PX_PER_MM)}mm` }
                    }
                    onPointerDown={(e) => onGuideDown(axis, i, e)}
                  />
                ) : null}
              </div>
            )),
          )
        : null}
      {mine ? (
        <>
          {snap.lines.map((l, i) => (
            <div
              key={`l${i}`}
              className={`ov-snap ov-snap--${l.axis} ov-snap--${l.kind}`}
              style={
                l.axis === 'x'
                  ? {
                      left: `${l.pos}mm`,
                      top: `${l.from}mm`,
                      height: `${l.to - l.from}mm`,
                      width: `${hair}mm`,
                    }
                  : {
                      top: `${l.pos}mm`,
                      left: `${l.from}mm`,
                      width: `${l.to - l.from}mm`,
                      height: `${hair}mm`,
                    }
              }
            />
          ))}
          {snap.gaps.map((g, i) => (
            <div
              key={`g${i}`}
              className={`ov-gap ov-gap--${g.axis}`}
              style={
                g.axis === 'x'
                  ? { left: `${g.from}mm`, width: `${g.to - g.from}mm`, top: `${g.at}mm` }
                  : { top: `${g.from}mm`, height: `${g.to - g.from}mm`, left: `${g.at}mm` }
              }
            >
              <span className="ov-label" style={{ fontSize: `${11 / (zoom * PX_PER_MM)}mm` }}>
                {g.label}
              </span>
            </div>
          ))}
          {snap.sizes.map((s, i) => (
            <div
              key={`s${i}`}
              className="ov-size"
              style={{
                left: `${s.rect.x}mm`,
                top: `${s.rect.y}mm`,
                width: `${s.rect.w}mm`,
                height: `${s.rect.h}mm`,
                borderWidth: `${hair}mm`,
              }}
            >
              <span className="ov-label" style={{ fontSize: `${11 / (zoom * PX_PER_MM)}mm` }}>
                {s.label}
              </span>
            </div>
          ))}
        </>
      ) : null}
    </div>
  );
}

export { COVER_CELL_PAGE };

// -------------------------------------------------------------------------------------------------- rulers
export function niceStep(pxPerMm: number): number {
  const target = 60 / pxPerMm; // about 60 screen px between labels
  const steps = [1, 2, 5, 10, 20, 50, 100, 200];
  return steps.find((s) => s >= target) ?? 200;
}

interface RulerProps {
  orientation: 'h' | 'v';
  /** Screen position of the page origin along this ruler's axis, relative to the ruler. */
  origin: number;
  zoom: number;
  length: number;
  onGuideStart: (axis: 'x' | 'y', e: React.PointerEvent) => void;
}
export function Ruler({ orientation, origin, zoom, length, onGuideStart }: RulerProps) {
  const pxMm = zoom * PX_PER_MM;
  const step = niceStep(pxMm);
  const first = Math.floor(-origin / pxMm / step) * step;
  const last = Math.ceil((length - origin) / pxMm / step) * step;
  const ticks: number[] = [];
  for (let mm = first; mm <= last; mm += step) ticks.push(mm);
  return (
    <div
      className={`studio-ruler studio-ruler--${orientation}`}
      onPointerDown={(e) => onGuideStart(orientation === 'h' ? 'y' : 'x', e)}
      role="presentation"
      title="Drag to place a guide"
    >
      {ticks.map((mm) => {
        const pos = origin + mm * pxMm;
        return (
          <span
            key={mm}
            className="studio-ruler__tick"
            style={orientation === 'h' ? { left: pos } : { top: pos }}
            data-mm={mm}
          >
            <i>{mm}</i>
          </span>
        );
      })}
    </div>
  );
}
