import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import type { Hit, ThemeAxisWordsOut } from '../../../api/types';
import { lightTokens, nightTokens } from '../../../ui/tokens';
import { axisTint, type Poles } from '../lib/axis3d';
import { DotGrid, layoutSwarm } from '../lib/beeswarm';
import { DIM_ALPHA, type ColourBy, type PointColours } from '../lib/colourBy';
import { useElementSize, useResolvedTheme } from '../lib/hooks';
import { indexOfChunk, type MapData } from '../lib/mapData';
import { MARKER_GAP, markerRadius, placeMarkers } from '../lib/markers';
import { hexToRgb01, rankColour, sourceColour } from '../lib/palette';
import { WORD_ROW_PX, WORD_ROWS, WORDS_BAND_PX, placeAxisWords } from '../lib/themeWords';
import { useMapStyle } from '../lib/useMapStyle';
import { HoverCard, type HoverInfo } from './HoverCard';
import type { MapViewHandle } from './MapView3D';
import { ResultMarker, StateRing } from './ResultMarker';

/** Room left and right of the line, so the end dots and the pole names are never cut. */
const PAD_X = 28;
/** The pole names sit in a row under the swarm. */
const FOOT_H = 40;
/** The swarm keeps at least this much height; the words give way first. */
const MIN_SWARM_H = 90;
const WORDS_BAND_PAD = 14;
/**
 * Room reserved above the swarm for the words along the axis (Theme words, 3A): each word sits at its own score on the
 * same line as the dots, in up to three rows so no two labels overlap. It is used only while the words are on; with them
 * off the swarm has the whole height.
 */
export const WORDS_BAND = WORDS_BAND_PX;
const MAX_ZOOM = 24;
const PICK_REACH = 9;

export interface MapViewAxisProps {
  map: MapData;
  hits: readonly Hit[];
  /** Each passage's score on the axis, in map order (the engine's `all_scores` of an axis query). */
  allScores: readonly number[] | undefined;
  poles: Poles;
  selectedId: string;
  colourBy: ColourBy;
  pointColours: PointColours | null;
  /** 1 for a passage the filters leave out (drawn faint). */
  dim: Uint8Array | null;
  onSelect(id: string): void;
  onStep(dir: number): void;
  info(id: string): HoverInfo | null;
  /**
   * Words along the line (null: not asked for). `data` is the engine's answer once it has one; `note` says what is going
   * on while it has not (preparing the word list, an error) and `onPick` is a click on a word.
   */
  words?: { data: ThemeAxisWordsOut | null; note: ReactNode; onPick(word: string): void } | null;
}

/** The padded range of the scores, so the end dots do not sit on the edge. */
export function strip(values: readonly number[]): { lo: number; hi: number } {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (!Number.isFinite(lo)) return { lo: 0, hi: 1 };
  if (hi - lo < 1e-6) return { lo: lo - 0.05, hi: hi + 0.05 };
  const pad = (hi - lo) * 0.03;
  return { lo: lo - pad, hi: hi + pad };
}

/**
 * The axis strip: an A to B axis query shown as a line, pole A on the left and pole B on the right, every passage a dot
 * at its score, stacked above and below the line where they crowd (a beeswarm, lib/beeswarm.ts). Results are the
 * numbered markers; hover, selection and the keyboard work as on the other views.
 */
export const MapViewAxis = forwardRef<MapViewHandle, MapViewAxisProps>(
  function MapViewAxis(props, ref) {
    const { map, hits, allScores, poles, selectedId, colourBy, onSelect, onStep, info } = props;
    const theme = useResolvedTheme();
    const tk = theme === 'night' ? nightTokens : lightTokens;
    const mapStyle = useMapStyle();
    const body = useRef<HTMLDivElement>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    const size = useElementSize(body);
    const [zoom, setZoom] = useState(1);
    const [pan, setPan] = useState(0);
    const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null);
    const n = map.ids.length;
    const values = allScores && allScores.length === n ? allScores : null;
    const full = useMemo(() => (values ? strip(values) : { lo: 0, hi: 1 }), [values]);

    // The rows of words that fit above the swarm: fewer in a short window, none when the swarm would be squeezed flat.
    const wordRows = props.words
      ? Math.max(
          0,
          Math.min(
            WORD_ROWS,
            Math.floor((size.h - FOOT_H - MIN_SWARM_H - WORDS_BAND_PAD) / WORD_ROW_PX),
          ),
        )
      : 0;
    const band = wordRows > 0 ? Math.min(wordRows * WORD_ROW_PX + WORDS_BAND_PAD, WORDS_BAND) : 0;
    const W = Math.max(size.w - 2 * PAD_X, 60);
    const midY = band + (size.h - band - FOOT_H) / 2;
    const maxHalf = Math.max((size.h - band - FOOT_H) / 2 - 4, 12);
    const clampPan = useCallback((p: number, z: number) => Math.min(Math.max(p, 0), 1 - 1 / z), []);
    const span = (full.hi - full.lo) / zoom;
    const viewLo = full.lo + pan * (full.hi - full.lo);
    const xOfScore = useCallback(
      (v: number) => PAD_X + ((v - viewLo) / span) * W,
      [viewLo, span, W],
    );

    // The words along the line: placed by their score on the passages' own scale, in rows that never overlap.
    const wordData = props.words?.data ?? null;
    const wordsPlaced = useMemo(
      () =>
        wordData && values
          ? placeAxisWords(wordData.words, {
              lo: wordData.lo,
              hi: wordData.hi,
              strip: full,
              xOfScore,
              minX: PAD_X,
              maxX: PAD_X + W,
              rows: wordRows,
              perRegion: 3,
              regionPx: 150,
              gap: 6,
            })
          : null,
      [wordData, values, full, xOfScore, W, wordRows],
    );

    // Which passages are on the line now (the zoomed window), and where the swarm puts them.
    const placed = useMemo(() => {
      if (!values) return null;
      const idx: number[] = [];
      const xs: number[] = [];
      for (let i = 0; i < n; i++) {
        const v = values[i]!;
        if (!Number.isFinite(v)) continue;
        const x = xOfScore(v);
        if (x < PAD_X - 6 || x > PAD_X + W + 6) continue;
        idx.push(i);
        xs.push(x);
      }
      const swarm = layoutSwarm(xs, {
        maxHalf,
        x0: PAD_X,
        rMax: xs.length <= 300 ? 5 : xs.length <= 1200 ? 4 : 3.5,
      });
      const px = new Float64Array(idx.length);
      const py = new Float64Array(idx.length);
      for (let k = 0; k < idx.length; k++) {
        px[k] = swarm.x[k]!;
        py[k] = midY + swarm.y[k]!;
      }
      return { idx, px, py, swarm, grid: new DotGrid(px, py) };
    }, [values, n, xOfScore, W, maxHalf, midY]);

    const slotOf = useMemo(() => {
      const m = new Map<number, number>();
      placed?.idx.forEach((i, k) => m.set(i, k));
      return m;
    }, [placed]);
    const dotAt = (i: number): { x: number; y: number } | null => {
      const k = slotOf.get(i);
      return k === undefined || !placed ? null : { x: placed.px[k]!, y: placed.py[k]! };
    };

    // ---- drawing the dots (one canvas; the numbered results and the rings are SVG on top)
    const colourOf = useCallback(
      (i: number): string =>
        props.pointColours?.(i) ??
        (colourBy === 'source'
          ? sourceColour(map.sourceIdx[i]!, mapStyle.categories)
          : axisTint(values![i]!, full.lo, full.hi, tk['ink-3'], mapStyle.axis)),
      [props.pointColours, colourBy, map, mapStyle.categories, mapStyle.axis, values, full, tk],
    );
    const dim = props.dim;
    /** How many dots the filters leave out (drawn faint): the e2e specs read it, since the dots are on a canvas. */
    const dimmedCount = useMemo(() => {
      let c = 0;
      if (dim) for (let i = 0; i < dim.length; i++) if (dim[i]) c++;
      return c;
    }, [dim]);
    useEffect(() => {
      const el = canvas.current;
      if (!el || !placed) return;
      const dpr = window.devicePixelRatio || 1;
      el.width = Math.max(Math.round(size.w * dpr), 1);
      el.height = Math.max(Math.round(size.h * dpr), 1);
      const g = el.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, size.w, size.h);
      const base = placed.idx.length < 3000 ? 0.85 : 0.6;
      const r = placed.swarm.r;
      for (let k = 0; k < placed.idx.length; k++) {
        const i = placed.idx[k]!;
        const [cr, cg, cb] = hexToRgb01(colourOf(i)).map((c) => Math.round(c * 255));
        g.globalAlpha = dim && dim[i] ? base * DIM_ALPHA : base;
        g.fillStyle = `rgb(${cr} ${cg} ${cb})`;
        g.beginPath();
        g.arc(placed.px[k]!, placed.py[k]!, r, 0, Math.PI * 2);
        g.fill();
      }
      g.globalAlpha = 1;
    }, [placed, colourOf, dim, size.w, size.h]);

    // ---- the results: numbered markers at their dots
    const hitById = useMemo(() => new Map(hits.map((h) => [h.chunk_id, h])), [hits]);
    const markerIn = useMemo(() => {
      const out: { key: string; rank: number; x: number; y: number; i: number }[] = [];
      for (const h of hits) {
        const i = indexOfChunk(map, h.chunk_id);
        const at = i >= 0 ? dotAt(i) : null;
        if (at) out.push({ key: h.chunk_id, rank: h.rank, x: at.x, y: at.y, i });
      }
      return out;
    }, [hits, map, placed, slotOf]);
    const markers = useMemo(() => placeMarkers(markerIn, MARKER_GAP), [markerIn]);
    const pointOfMarker = useMemo(() => new Map(markerIn.map((m) => [m.key, m.i])), [markerIn]);

    // ---- picking: a result marker first, then the nearest dot
    const pickAt = useCallback(
      (x: number, y: number): string => {
        let best = '';
        let bestSq = (markerRadius(1, 1, true) + 4) ** 2;
        for (const m of markerIn) {
          const d = (m.x - x) ** 2 + (m.y - y) ** 2;
          if (d < bestSq) {
            bestSq = d;
            best = m.key;
          }
        }
        if (best) return best;
        if (!placed) return '';
        const k = placed.grid.nearest(x, y, Math.max(placed.swarm.r + 3, PICK_REACH));
        return k >= 0 ? map.ids[placed.idx[k]!]! : '';
      },
      [markerIn, placed, map],
    );

    const zoomAt = useCallback(
      (factor: number, atX = PAD_X + W / 2) => {
        const next = Math.min(Math.max(zoom * factor, 1), MAX_ZOOM);
        if (next === zoom) return;
        const frac = Math.min(Math.max((atX - PAD_X) / W, 0), 1);
        const anchor = pan + frac / zoom;
        setZoom(next);
        setPan(clampPan(anchor - frac / next, next));
      },
      [zoom, pan, W, clampPan],
    );
    useImperativeHandle(
      ref,
      () => ({
        reset() {
          setZoom(1);
          setPan(0);
        },
        zoomBy: (f: number) => zoomAt(f),
        focus(chunkId: string) {
          const i = indexOfChunk(map, chunkId);
          if (i < 0 || !values) return;
          const t = (values[i]! - full.lo) / (full.hi - full.lo);
          if (t < pan || t > pan + 1 / zoom) setPan(clampPan(t - 0.5 / zoom, zoom));
        },
      }),
      [zoomAt, map, values, full, pan, zoom, clampPan],
    );

    // ---- pointer and keyboard
    const drag = useRef<{ x: number; travel: number } | null>(null);
    const local = (e: { clientX: number; clientY: number }): [number, number] => {
      const r = body.current!.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const onPointerDown = (e: React.PointerEvent) => {
      body.current?.focus({ preventScroll: true });
      drag.current = { x: e.clientX, travel: 0 };
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    };
    const onPointerMove = (e: React.PointerEvent) => {
      const d = drag.current;
      if (d) {
        const dx = e.clientX - d.x;
        d.x = e.clientX;
        d.travel += Math.abs(dx);
        if (d.travel > 4 && zoom > 1) setPan((p) => clampPan(p - dx / (W * zoom), zoom));
        return;
      }
      const [x, y] = local(e);
      const id = pickAt(x, y);
      setHover(id ? { id, x, y } : null);
    };
    const onPointerUp = (e: React.PointerEvent) => {
      const d = drag.current;
      drag.current = null;
      if (!d || d.travel > 4) return;
      const [x, y] = local(e);
      const id = pickAt(x, y);
      if (id) onSelect(id);
    };
    const onPointerCancel = () => {
      drag.current = null;
      setHover(null);
    };
    useEffect(() => {
      const el = body.current;
      if (!el) return;
      const wheel = (e: WheelEvent) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        zoomAt(Math.exp(-e.deltaY * 0.0025), e.clientX - el.getBoundingClientRect().left);
      };
      el.addEventListener('wheel', wheel, { passive: false });
      return () => el.removeEventListener('wheel', wheel);
    }, [zoomAt]);

    /** The dot next to the selected one along the line (or the first or last when nothing is selected). */
    const stepAlong = (dir: number) => {
      if (!values) return;
      const order = (placed?.idx ?? []).slice().sort((a, b) => values[a]! - values[b]! || a - b);
      const open = order.filter((i) => !(dim && dim[i]));
      if (open.length === 0) return;
      const at = open.indexOf(indexOfChunk(map, selectedId));
      const next =
        at < 0 ? (dir > 0 ? 0 : open.length - 1) : Math.min(Math.max(at + dir, 0), open.length - 1);
      const id = map.ids[open[next]!]!;
      if (id !== selectedId) onSelect(id);
    };
    const onKeyDown = (e: React.KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      let handled = true;
      switch (e.key) {
        case 'ArrowLeft':
          stepAlong(-1);
          break;
        case 'ArrowRight':
          stepAlong(1);
          break;
        case '+':
        case '=':
          zoomAt(1.25);
          break;
        case '-':
          zoomAt(0.8);
          break;
        case 'r':
        case 'R':
          setZoom(1);
          setPan(0);
          break;
        case '[':
          onStep(-1);
          break;
        case ']':
          onStep(1);
          break;
        default:
          handled = false;
      }
      if (handled) e.preventDefault();
    };

    const selIdx = selectedId ? indexOfChunk(map, selectedId) : -1;
    const selAt = selIdx >= 0 ? dotAt(selIdx) : null;
    const hoverId = hover && hover.id !== selectedId ? hover.id : '';
    const hoverIdx = hoverId ? indexOfChunk(map, hoverId) : -1;
    const hoverAt = hoverIdx >= 0 ? dotAt(hoverIdx) : null;
    const hoverInfo = hover ? info(hover.id) : null;
    const ringR = (id: string): number => {
      const h = hitById.get(id);
      return h
        ? markerRadius(h.rank, hits.length, markers.find((m) => m.key === id)?.label ?? false)
        : (placed?.swarm.r ?? 3);
    };
    const description = `Axis strip: ${n.toLocaleString()} passages placed along the axis from ${poles.negative} on the left to ${poles.positive} on the right. ${hits.length} are results.`;
    const lineY = midY;

    return (
      <div className="sp-obs-strip" data-testid="axis-strip-view">
        <span id="sp-obs-strip-help" className="sp-sr-only">
          Each dot is a passage, placed by how far toward {poles.positive} or {poles.negative} it
          reads. Left and right arrow keys move the selection along the line, plus and minus zoom, R
          resets, square brackets step through results. The passages list holds the same results.
        </span>
        <div
          ref={body}
          className="sp-obs-strip__body"
          data-testid="map-axis"
          data-swarm-mode={placed?.swarm.mode}
          data-swarm-dots={placed?.idx.length ?? 0}
          data-dimmed={dimmedCount}
          data-swarm-radius={placed ? placed.swarm.r.toFixed(2) : undefined}
          role="group"
          aria-roledescription="Axis strip"
          tabIndex={0}
          aria-label={description}
          aria-describedby="sp-obs-strip-help"
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onPointerLeave={() => setHover(null)}
        >
          {values ? (
            <>
              <svg className="sp-obs-strip__rule" width={size.w} height={size.h} aria-hidden="true">
                <defs>
                  <marker
                    id="sp-obs-strip-arrow"
                    viewBox="0 0 8 8"
                    refX="7"
                    refY="4"
                    markerWidth="8"
                    markerHeight="8"
                    orient="auto"
                  >
                    <path d="M0 0L8 4L0 8z" className="sp-obs-axis__head" />
                  </marker>
                  <marker
                    id="sp-obs-strip-arrow-start"
                    viewBox="0 0 8 8"
                    refX="1"
                    refY="4"
                    markerWidth="8"
                    markerHeight="8"
                    orient="auto-start-reverse"
                  >
                    <path d="M0 0L8 4L0 8z" className="sp-obs-axis__head" />
                  </marker>
                </defs>
                <line
                  x1={PAD_X - 14}
                  x2={PAD_X + W + 14}
                  y1={lineY}
                  y2={lineY}
                  className="sp-obs-axis__line"
                  markerStart="url(#sp-obs-strip-arrow-start)"
                  markerEnd="url(#sp-obs-strip-arrow)"
                />
              </svg>
              {props.words ? (
                <>
                  <svg
                    className="sp-obs-strip__words"
                    width={size.w}
                    height={band}
                    role="group"
                    aria-label="Words along the axis"
                    data-testid="axis-words"
                    data-count={wordsPlaced?.placed.length ?? 0}
                    data-hidden={wordsPlaced?.hidden ?? 0}
                  >
                    {(wordsPlaced?.placed ?? []).map((w) => {
                      const y = band - 6 - w.row * WORD_ROW_PX;
                      return (
                        <g key={w.word} data-testid="axis-word" data-word={w.word} data-row={w.row}>
                          <line
                            className="sp-obs-strip__tick"
                            x1={w.at}
                            x2={w.at}
                            y1={y + 3}
                            y2={band - 1}
                          />
                          <text
                            className="sp-obs-strip__word"
                            x={w.x}
                            y={y}
                            data-name={w.name || undefined}
                            tabIndex={0}
                            role="button"
                            aria-label={`${w.word}: show the passages that use it`}
                            onPointerDown={(e) => e.stopPropagation()}
                            onPointerUp={(e) => e.stopPropagation()}
                            onClick={() => props.words?.onPick(w.word)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                e.stopPropagation();
                                props.words?.onPick(w.word);
                              }
                            }}
                          >
                            {w.word}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                  {props.words.note || wordRows === 0 ? (
                    <div
                      className="sp-obs-strip__note"
                      data-testid="axis-words-note"
                      onPointerDown={(e) => e.stopPropagation()}
                      onPointerUp={(e) => e.stopPropagation()}
                    >
                      {props.words.note ?? 'The window is too short for the words along the line.'}
                    </div>
                  ) : null}
                </>
              ) : null}
              <canvas ref={canvas} className="sp-obs-strip__canvas" aria-hidden="true" />
              <svg
                className="sp-obs-strip__marks"
                width={size.w}
                height={size.h}
                aria-hidden="true"
                data-testid="axis-strip-marks"
              >
                {markers.map((m) => (
                  <g
                    key={m.key}
                    className="sp-obs-marker"
                    data-rank={m.rank}
                    data-testid="rank-marker"
                  >
                    <ResultMarker
                      x={m.x}
                      y={m.y}
                      rank={m.rank}
                      total={hits.length}
                      fill={
                        props.pointColours
                          ? props.pointColours(pointOfMarker.get(m.key)!)!
                          : colourBy === 'source'
                            ? sourceColour(
                                map.sourceIdx[pointOfMarker.get(m.key)!]!,
                                mapStyle.categories,
                              )
                            : rankColour(m.rank, hits.length, theme, mapStyle.stops)
                      }
                      numbered={m.label && hits.length <= 30}
                    />
                  </g>
                ))}
                {hoverAt && hoverId ? (
                  <StateRing x={hoverAt.x} y={hoverAt.y} r={ringR(hoverId)} kind="hover" />
                ) : null}
                {selAt ? (
                  <StateRing x={selAt.x} y={selAt.y} r={ringR(selectedId)} kind="selected" />
                ) : null}
              </svg>
              <div className="sp-obs-strip__poles" data-testid="axis-poles">
                <span className="sp-obs-strip__pole sp-obs-strip__pole--a" title={poles.negative}>
                  <span aria-hidden="true">{'←'}</span>{' '}
                  <span data-testid="pole-a">{poles.negative}</span>
                </span>
                <span className="sp-obs-strip__pole sp-obs-strip__pole--b" title={poles.positive}>
                  <span data-testid="pole-b">{poles.positive}</span>{' '}
                  <span aria-hidden="true">{'→'}</span>
                </span>
              </div>
            </>
          ) : (
            <div className="sp-obs-viewer__state" role="status">
              Placing the passages on the axis{'…'}
            </div>
          )}
          {hover && hoverInfo ? (
            <HoverCard info={hoverInfo} x={hover.x} y={hover.y} width={size.w} height={size.h} />
          ) : null}
        </div>
      </div>
    );
  },
);
