import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Hit, QuerySourceStat, RegionItem } from '../../../api/types';
import { plotValue } from '../lib/format';
import { prefersReducedMotion, useElementSize, useResolvedTheme } from '../lib/hooks';
import { indexOfChunk, type MapData } from '../lib/mapData';
import { laneAt, map2d, scoreRange, type LaneGeometry } from '../lib/math';
import { placeMarkers } from '../lib/markers';
import {
  heightMeaning,
  hitsRankedTowardNegative,
  positionTicks,
  scaleCaption,
  scaleTicks,
  shortLabel,
  type AxisPoles,
} from '../lib/chart2d';
import { rankColour, sourceColour } from '../lib/palette';
import { useMapStyle } from '../lib/useMapStyle';
import { ResultMarker, StateRing } from './ResultMarker';
import { markerRadius } from '../lib/markers';
import type { ColourBy, PointColours } from '../lib/colourBy';
import { regionColour, regionName, type RegionView } from '../lib/regions';
import { themeBands, type ThemeBand } from '../lib/theme';
import { Select, Switch } from '../../../ui';
import { HoverCard, type HoverInfo } from './HoverCard';
import type { MapViewHandle } from './MapView3D';

const MIN_LANE = 104;
const PICK_RADIUS = 12;
/** Columns left of the plot: the rotated scale caption and the tick labels. */
const CAPTION_W = 22;
const TICK_W = 70;
const LEFT = CAPTION_W + TICK_W;
const RIGHT = 20;
const TOP = 4;
/** A little air under the last lane. */
const BOTTOM = 4;
/** The position axis is its own strip under the scrolling lanes, so it never scrolls out of sight. */
const AXIS_H = 38;
const AXIS_Y = 4;
/** The lane's own title sits in the top strip; a pin (9 px) never reaches into it. */
const PAD_T = 30;
const PAD_B = 22;
/** The theme band: its height, and the room it takes under a lane's baseline (band plus a gap). */
const BAND_H = 10;
const BAND_SPACE = BAND_H + 4;
const PIN_R = 10;

/** The "no theme" entry of the Theme picker. */
const NO_THEME = '__none__';

/** The picker's regions: the large ones, then the small ones inside them, each with its size. */
function themeOptions(view: RegionView | null | undefined) {
  if (!view) return [];
  return [...view.regions]
    .sort(
      (a, b) =>
        Number(a.level === 'fine') - Number(b.level === 'fine') || b.size - a.size || a.id - b.id,
    )
    .map((r) => ({
      value: String(r.id),
      label: `${r.level === 'fine' ? '→ ' : ''}${regionName(r)}`,
      description: `${r.level === 'fine' ? 'Small region' : 'Large region'} · ${r.size.toLocaleString()} passages`,
    }));
}

/** The area under a theme band's curve along a lane, from the band's baseline up (clipped to the lane's own box). */
function bandPath(
  values: Float32Array,
  xOf: (pos: number) => number,
  yBase: number,
  height: number,
  from: number,
  to: number,
): string {
  const bins = values.length;
  let pts = '';
  let first = -1;
  let last = -1;
  for (let k = 0; k < bins; k++) {
    const x = xOf((k + 0.5) / bins);
    if (x < from - 8 || x > to + 8) continue;
    if (first < 0) first = x;
    last = x;
    pts += `L${x.toFixed(1)} ${(yBase - values[k]! * height).toFixed(1)}`;
  }
  return first < 0 ? '' : `M${first.toFixed(1)} ${yBase}${pts}L${last.toFixed(1)} ${yBase}Z`;
}

export interface MapView2DProps {
  map: MapData;
  hits: readonly Hit[];
  /** One value per chunk in map order (the score, or the axis value), when the query returned them. */
  allScores?: readonly number[];
  sourceStats?: readonly QuerySourceStat[];
  titles: Readonly<Record<string, string>>;
  /** The two ends of an axis query, when the query is one: they label the vertical scale. */
  axis?: AxisPoles | null;
  selectedId: string;
  colourBy: ColourBy;
  /** Colours by category (a source field or a region): the colour of each point. Wins over `colourBy`. */
  pointColours?: PointColours | null;
  /** 1 for a point the filters leave out: a lane whose source is left out is drawn faint. */
  dim?: Uint8Array | null;
  showAllSources: boolean;
  /** The regions of the map: the Theme picker offers them. Absent until they are ready. */
  regions?: RegionView | null;
  /** The region whose passages are traced along each source (Theme), or null. */
  theme?: RegionItem | null;
  onTheme?(regionId: number): void;
  onSelect(chunkId: string): void;
  onStep(direction: number): void;
  info(chunkId: string): HoverInfo | null;
}

export interface LaneInfo {
  /** Index into map.sources. */
  mapLane: number;
  sourceId: string;
  title: string;
  results: number;
  chunks: number;
}

/** Lanes to draw: every source, minus those the query did not retrieve from unless "Show all sources" is on. */
export function visibleLanes(
  map: MapData,
  hits: readonly Hit[],
  stats: readonly QuerySourceStat[] | undefined,
  titles: Readonly<Record<string, string>>,
  showAll: boolean,
): { lanes: LaneInfo[]; hidden: number } {
  const hasQuery = hits.length > 0 || (stats?.length ?? 0) > 0;
  const withResults = new Set<string>();
  if (stats && stats.length > 0) {
    for (const s of stats) if (s.has_results) withResults.add(s.source_id);
  } else {
    for (const h of hits) withResults.add(h.source_id);
  }
  const counts = new Map<string, number>();
  for (const h of hits) counts.set(h.source_id, (counts.get(h.source_id) ?? 0) + 1);
  const all: LaneInfo[] = map.sources.map((sid, i) => ({
    mapLane: i,
    sourceId: sid,
    title: titles[sid] ?? stats?.find((s) => s.source_id === sid)?.source_title ?? sid,
    results: counts.get(sid) ?? 0,
    chunks: map.laneCounts[i] ?? 0,
  }));
  if (!hasQuery || showAll) return { lanes: all, hidden: 0 };
  const lanes = all.filter((l) => withResults.has(l.sourceId));
  // Never an empty chart: if nothing matched anywhere, show every lane.
  return lanes.length === 0
    ? { lanes: all, hidden: 0 }
    : { lanes, hidden: all.length - lanes.length };
}

/** One lane's theme band: the density of the theme's passages along the source, as a thin area under the lane. */
function ThemeBandMark({
  band,
  source,
  colour,
  y,
  xOf,
  from,
  to,
}: {
  band: ThemeBand | undefined;
  source: string;
  colour: string;
  y: number;
  xOf(pos: number): number;
  from: number;
  to: number;
}) {
  if (!band) return null;
  let peak = 0;
  for (const v of band.values) if (v > peak) peak = v;
  return (
    <g
      data-testid="theme-band"
      data-source={source}
      data-members={band.members}
      data-peak={peak.toFixed(3)}
    >
      <line x1={from} x2={to} y1={y} y2={y} className="sp-obs-band__track" />
      <path
        d={bandPath(band.values, xOf, y, BAND_H, from, to)}
        className="sp-obs-band"
        fill={colour}
      >
        <title>
          {band.members === 1
            ? '1 passage of the theme in this source'
            : `${band.members} passages of the theme in this source`}
        </title>
      </path>
    </g>
  );
}

export const MapView2D = forwardRef<MapViewHandle, MapView2DProps>(function MapView2D(props, ref) {
  const {
    map,
    hits,
    allScores,
    sourceStats,
    titles,
    axis,
    selectedId,
    colourBy,
    onSelect,
    onStep,
    info,
  } = props;
  const theme = useResolvedTheme();
  const mapStyle = useMapStyle();
  const wrap = useRef<HTMLDivElement>(null);
  const outer = useRef<HTMLDivElement>(null);
  const size = useElementSize(wrap);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState(0);
  const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null);
  const [showFaint, setShowFaint] = useState(true);
  const hasScores = Boolean(
    allScores && allScores.length === map.ids.length && allScores.length > 0,
  );

  const { lanes } = useMemo(
    () => visibleLanes(map, hits, sourceStats, titles, props.showAllSources),
    [map, hits, sourceStats, titles, props.showAllSources],
  );
  const laneOfSource = useMemo(() => new Map(lanes.map((l, i) => [l.sourceId, i])), [lanes]);
  // Lanes whose source the filters leave out (only visible with "Show all sources").
  const laneDim = useMemo(() => {
    const out = new Set<string>();
    if (props.dim)
      for (let i = 0; i < props.dim.length; i++)
        if (props.dim[i]) out.add(map.sources[map.sourceIdx[i]!]!);
    return out;
  }, [props.dim, map]);
  // Colours follow the source's place in the whole map, so they match the legend and the 3D view whichever lanes are shown.
  const colourOfSource = useMemo(
    () => new Map(map.sources.map((sid, i) => [sid, sourceColour(i, mapStyle.categories)])),
    [map.sources, mapStyle.categories],
  );
  // The score axis runs from the lowest to the highest score shown, so the ranked passages spread over the whole lane.
  // An axis query ranks toward one pole, which can be the negative one: that end goes on top, so a taller stem is a better rank.
  const flip = useMemo(() => Boolean(axis) && hitsRankedTowardNegative(hits), [axis, hits]);
  const plotOf = useCallback((h: Hit) => (flip ? -plotValue(h) : plotValue(h)), [flip]);
  const plotScores = useMemo(
    () => (flip && allScores ? allScores.map((v) => -v) : allScores),
    [flip, allScores],
  );
  const range = useMemo(() => scoreRange(hits.map(plotOf)), [hits, plotOf]);
  const sectionsOf = useMemo(
    () => new Map((sourceStats ?? []).map((s) => [s.source_id, s.sections ?? []])),
    [sourceStats],
  );

  // Theme trace: where one region's passages sit along each source (a band under each lane).
  const bands: Map<string, ThemeBand> | null = useMemo(
    () => (props.regions && props.theme ? themeBands(map, props.regions, props.theme) : null),
    [map, props.regions, props.theme],
  );
  const bandColour = useMemo(() => {
    const t = props.theme;
    if (!t || !props.regions) return undefined;
    return regionColour(
      props.regions,
      t.level === 'fine' ? (t.parent ?? -1) : t.id,
      'var(--ink-3)',
      mapStyle.categories,
    );
  }, [props.regions, props.theme, mapStyle.categories]);
  const padB = bands ? PAD_B + BAND_SPACE : PAD_B;

  const availH = Math.max(size.h - TOP - BOTTOM, MIN_LANE);
  const laneH = Math.max(MIN_LANE, availH / Math.max(lanes.length, 1));
  const svgH = TOP + lanes.length * laneH + BOTTOM;
  const width = Math.max(size.w - LEFT - RIGHT, 100);
  const geom: LaneGeometry = useMemo(
    () => ({
      left: LEFT,
      width,
      top: TOP,
      laneH,
      padT: PAD_T,
      padB,
      smin: range.lo,
      smax: range.hi,
      zoom,
      pan,
      scrollY: 0,
    }),
    [width, laneH, range, zoom, pan, padB],
  );

  const clampPan = useCallback(
    (p: number, z: number) => Math.min(Math.max(p, 0), Math.max(1 - 1 / z, 0)),
    [],
  );
  const zoomAt = useCallback(
    (factor: number, anchorX?: number) => {
      setZoom((z) => {
        const nz = Math.min(Math.max(z * factor, 1), 40);
        setPan((p) => {
          const ax = anchorX ?? LEFT + width / 2;
          const under = p + (ax - LEFT) / (width * z);
          return clampPan(under - (ax - LEFT) / (width * nz), nz);
        });
        return nz;
      });
    },
    [width, clampPan],
  );

  useImperativeHandle(
    ref,
    () => ({
      reset: () => {
        setZoom(1);
        setPan(0);
        wrap.current?.scrollTo?.({ top: 0 });
      },
      zoomBy: (f: number) => zoomAt(f),
      focus: (id: string) => {
        const i = indexOfChunk(map, id);
        if (i < 0) return;
        const z = Math.max(zoom, 4);
        setZoom(z);
        setPan(clampPan(map.position[i]! - 0.5 / z, z));
        // The chart can be taller than its box: bring the passage's lane into view too.
        const lane = laneOfSource.get(map.sources[map.sourceIdx[i]!]!);
        const box = wrap.current;
        if (lane !== undefined && box) {
          const top = TOP + lane * laneH;
          const want = top - Math.max((box.clientHeight - laneH) / 2, 0);
          box.scrollTo?.({
            top: Math.max(want, 0),
            behavior: prefersReducedMotion() ? 'auto' : 'smooth',
          });
        }
      },
    }),
    [map, zoom, zoomAt, clampPan, laneOfSource, laneH],
  );

  // ------------------------------------------------------------ points
  const hitPoint = useCallback(
    (
      h: Hit,
    ): {
      x: number;
      y: number;
      lane: number;
      v: number;
    } | null => {
      const lane = laneOfSource.get(h.source_id);
      if (lane === undefined) return null;
      const i = indexOfChunk(map, h.chunk_id);
      const pos = i >= 0 ? map.position[i]! : h.position;
      const v = plotOf(h);
      const [x, y] = map2d(pos, v, lane, geom);
      return { x, y, lane, v };
    },
    [laneOfSource, map, geom, plotOf],
  );
  const hitById = useMemo(() => new Map(hits.map((h) => [h.chunk_id, h])), [hits]);

  const { dots, ticks } = useMemo(() => {
    const dots: string[] = lanes.map(() => '');
    const ticks: string[] = lanes.map(() => '');
    const seen = new Set<number>();
    const seenTick = new Set<number>();
    const lo = -LEFT - 20;
    const hi = LEFT + width + 20;
    for (let i = 0; i < (showFaint ? map.ids.length : 0); i++) {
      const lane = laneOfSource.get(map.sources[map.sourceIdx[i]!]!);
      if (lane === undefined) continue;
      const x = LEFT + (map.position[i]! - pan) * zoom * width;
      if (x < lo || x > hi) continue;
      // The density strip: one tick per pixel column along the foot of the lane, for every passage of the source.
      const col = Math.floor(x);
      const tkey = lane * 100000 + col;
      if (!seenTick.has(tkey)) {
        seenTick.add(tkey);
        const base = TOP + (lane + 1) * laneH - padB;
        ticks[lane] += `M${x.toFixed(1)} ${(base + 1).toFixed(1)}v6`;
      }
      // Passages that scored inside the axis range also show as faint dots (the rest would only pile on the edge).
      if (hasScores && plotScores![i]! >= range.lo && plotScores![i]! <= range.hi) {
        const [, y] = map2d(map.position[i]!, plotScores![i]!, lane, geom);
        const key = (lane * 4096 + (Math.floor(y) >> 1)) * 8192 + (Math.floor(x) >> 1);
        if (seen.has(key)) continue;
        seen.add(key);
        dots[lane] += `M${x.toFixed(1)} ${y.toFixed(1)}h0`;
      }
    }
    return { dots, ticks };
  }, [
    map,
    lanes,
    laneOfSource,
    plotScores,
    hasScores,
    geom,
    pan,
    zoom,
    width,
    laneH,
    padB,
    showFaint,
    range,
  ]);

  // ------------------------------------------------------------ interaction
  const pickAt = useCallback(
    (at: [number, number]): string => {
      let best = '';
      let bestD = PICK_RADIUS * PICK_RADIUS;
      for (const h of hits) {
        const p = hitPoint(h);
        if (!p) continue;
        const d = (p.x - at[0]) ** 2 + (p.y - at[1]) ** 2;
        if (d < bestD) {
          bestD = d;
          best = h.chunk_id;
        }
      }
      if (best) return best;
      const lane = laneAt(at[1], lanes.length, geom);
      if (lane < 0) return '';
      let bestSq = hasScores ? 81 : 25;
      for (let i = 0; i < (showFaint ? map.ids.length : 0); i++) {
        if (laneOfSource.get(map.sources[map.sourceIdx[i]!]!) !== lane) continue;
        const x = LEFT + (map.position[i]! - pan) * zoom * width;
        if (Math.abs(x - at[0]) > 9) continue;
        if (hasScores && plotScores![i]! >= range.lo && plotScores![i]! <= range.hi) {
          const [, y] = map2d(map.position[i]!, plotScores![i]!, lane, geom);
          const d = (x - at[0]) ** 2 + (y - at[1]) ** 2;
          if (d < bestSq) {
            bestSq = d;
            best = map.ids[i]!;
          }
        } else {
          // the density strip along the foot of the lane
          const base = TOP + (lane + 1) * laneH - padB;
          if (Math.abs(at[1] - (base + 4)) > 8) continue;
          const d = (x - at[0]) ** 2;
          if (d < bestSq) {
            bestSq = d;
            best = map.ids[i]!;
          }
        }
      }
      return best;
    },
    [
      hits,
      hitPoint,
      lanes.length,
      geom,
      hasScores,
      map,
      laneOfSource,
      pan,
      zoom,
      width,
      plotScores,
      laneH,
      padB,
      showFaint,
      range,
    ],
  );

  const drag = useRef<{ x: number; travel: number } | null>(null);
  const local = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = wrap.current!.getBoundingClientRect();
    return [
      e.clientX - r.left + wrap.current!.scrollLeft,
      e.clientY - r.top + wrap.current!.scrollTop,
    ];
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.target instanceof HTMLElement && e.target.closest('.never')) return;
    wrap.current?.focus({ preventScroll: true });
    drag.current = { x: e.clientX, travel: 0 };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (d) {
      const dx = e.clientX - d.x;
      d.x = e.clientX;
      d.travel += Math.abs(dx);
      if (d.travel > 4 && zoom > 1) setPan((p) => clampPan(p - dx / (width * zoom), zoom));
      return;
    }
    if (e.target instanceof HTMLElement && e.target.closest('.never')) {
      setHover(null);
      return;
    }
    const at = local(e);
    const id = pickAt(at);
    setHover(
      id ? { id, x: at[0] - wrap.current!.scrollLeft, y: at[1] - wrap.current!.scrollTop } : null,
    );
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.travel > 4) return;
    if (e.target instanceof HTMLElement && e.target.closest('.never')) return;
    const id = pickAt(local(e));
    if (id) onSelect(id);
  };

  const onPointerCancel = () => {
    // The system took the pointer (a touch turned into a scroll, a window lost it): no drag, no click, no stale hover.
    drag.current = null;
    setHover(null);
  };

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return; // plain wheel scrolls the lanes
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * 0.0025), e.clientX - r.left);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [zoomAt]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    // Ctrl+R, Ctrl+- and friends belong to the browser and the app, not to the chart's single keys.
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    let handled = true;
    switch (e.key) {
      case 'ArrowLeft':
        setPan((p) => clampPan(p - 0.1 / zoom, zoom));
        break;
      case 'ArrowRight':
        setPan((p) => clampPan(p + 0.1 / zoom, zoom));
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

  const selected = selectedId ? hitById.get(selectedId) : undefined;
  const selectedFaint = selectedId && !selected ? indexOfChunk(map, selectedId) : -1;
  const description = `Positions view: ${hits.length} results across ${lanes.length} sources. Each lane is one source, left to right through the text; ${heightMeaning(axis, flip)}.${props.theme ? ` The band under each lane shows where the theme ${regionName(props.theme)} sits along that source.` : ''}`;
  const hoverInfo = hover ? info(hover.id) : null;
  const innerH = laneH - PAD_T - padB;
  const pins = useMemo(() => {
    const placed: { key: string; rank: number; x: number; y: number }[] = [];
    for (const h of hits) {
      const p = hitPoint(h);
      if (!p || p.x < LEFT - 8 || p.x > LEFT + width + 8) continue;
      placed.push({ key: h.chunk_id, rank: h.rank, x: p.x, y: p.y });
    }
    return placed;
  }, [hits, hitPoint, width]);
  const pinLayout = useMemo(() => placeMarkers(pins, 2 * PIN_R), [pins]);

  const pinRadius = (h: Hit) =>
    markerRadius(
      h.rank,
      hits.length,
      (pinLayout.find((m) => m.key === h.chunk_id)?.label ?? false) && hits.length <= 30,
    );
  const hovered = hover && hover.id !== selectedId ? hitById.get(hover.id) : undefined;
  const hoverPoint = hovered ? hitPoint(hovered) : null;

  const showScale = hits.length > 0;
  const caption = scaleCaption(axis, flip);
  const titleChars = Math.max(Math.floor((width - 8) / 7.4), 8);
  const xOf = (pos: number) => LEFT + (pos - pan) * zoom * width;
  const xTicks = positionTicks(pan, zoom);

  /** Chapter marks of each lane inside the visible window, thinned so their labels never overlap. */
  const chapterMarks = useMemo(
    () =>
      lanes.map((l) => {
        const out: { x: number; label: string; text: string }[] = [];
        let lastEnd = -Infinity;
        for (const sec of sectionsOf.get(l.sourceId) ?? []) {
          const x = LEFT + (sec.position - pan) * zoom * width;
          if (x < LEFT - 1 || x > LEFT + width + 1) continue;
          const text = shortLabel(sec.label, 12);
          const room = text.length * 6.2 + 8;
          const showText = x >= lastEnd && x + room <= LEFT + width;
          if (showText) lastEnd = x + room;
          out.push({ x, label: sec.label, text: showText ? text : '' });
        }
        return out;
      }),
    [lanes, sectionsOf, pan, zoom, width],
  );

  return (
    <div ref={outer} className="sp-obs-view2d">
      <span id="sp-obs-2d-help" className="sp-sr-only">
        Scroll to move between sources, Ctrl and scroll to zoom, drag to pan when zoomed. Arrow keys
        pan, plus and minus zoom, R resets, square brackets step through results. The passages list
        holds the same results.
      </span>
      <div className="sp-obs-view2d__head">
        <p className="sp-obs-view2d__title">Position in the source</p>
        <span
          className="sp-obs-view2d__theme"
          title={
            props.regions
              ? 'Trace one region of the map along each source'
              : 'The regions of the map are not ready yet'
          }
        >
          <Select
            label="Theme"
            size="sm"
            value={props.theme ? String(props.theme.id) : NO_THEME}
            disabled={!props.regions || !props.onTheme}
            options={[{ value: NO_THEME, label: 'Theme: none' }, ...themeOptions(props.regions)]}
            onValueChange={(v) => props.onTheme?.(v === NO_THEME ? -1 : Number(v))}
          />
        </span>
        <Switch
          label="All passages"
          checked={showFaint}
          onCheckedChange={setShowFaint}
          className="sp-obs-view2d__faint"
        />
      </div>
      <div className="sp-obs-view2d__body">
        <div
          ref={wrap}
          className="sp-obs-view2d__scroll"
          data-testid="map-2d"
          role="group"
          aria-roledescription="Positions view"
          tabIndex={0}
          aria-label={description}
          aria-describedby="sp-obs-2d-help"
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onPointerLeave={() => setHover(null)}
        >
          <svg
            width={size.w}
            height={svgH}
            className="sp-obs-view2d__svg"
            aria-hidden="true"
            data-testid="lanes-svg"
          >
            <defs>
              {lanes.map((l, i) => (
                <clipPath key={l.sourceId} id={`sp-obs-clip-${i}`}>
                  <rect x={LEFT - 6} y={TOP + i * laneH} width={width + 12} height={laneH} />
                </clipPath>
              ))}
            </defs>
            {lanes.map((l, i) => {
              const top = TOP + i * laneH;
              const base = top + laneH - padB;
              const scaleTicks2 = showScale ? scaleTicks(range.lo, range.hi, flip, axis) : [];
              return (
                <g
                  key={l.sourceId}
                  className="sp-obs-lane"
                  data-testid="lane"
                  data-source={l.sourceId}
                  data-dim={laneDim.has(l.sourceId) ? 'true' : undefined}
                >
                  {i % 2 === 0 ? (
                    <rect x={0} y={top} width={size.w} height={laneH} className="sp-obs-lane__bg" />
                  ) : null}
                  <line
                    x1={0}
                    y1={top + laneH}
                    x2={size.w}
                    y2={top + laneH}
                    className="sp-obs-lane__rule"
                  />
                  {scaleTicks2.map((t) => (
                    <line
                      key={`g${t.at}`}
                      x1={LEFT}
                      y1={base - t.at * innerH}
                      x2={LEFT + width}
                      y2={base - t.at * innerH}
                      className={t.at === 0 ? 'sp-obs-lane__base' : 'sp-obs-lane__grid'}
                    />
                  ))}
                  {showScale ? null : (
                    <line
                      x1={LEFT}
                      y1={base}
                      x2={LEFT + width}
                      y2={base}
                      className="sp-obs-lane__base"
                    />
                  )}
                  <text
                    x={LEFT}
                    y={top + 15}
                    className="sp-obs-lane__title"
                    data-testid="lane-title"
                  >
                    <title>{l.title}</title>
                    {shortLabel(l.title, titleChars)}
                    <tspan className="sp-obs-lane__count" dx="8">
                      {l.results === 1 ? '1 result' : `${l.results} results`}
                    </tspan>
                  </text>
                  {scaleTicks2.map((t) => (
                    <text
                      key={t.at}
                      x={LEFT - 8}
                      y={base - t.at * innerH}
                      dy="0.35em"
                      textAnchor="end"
                      className="sp-obs-lane__tick"
                      data-testid="score-tick"
                    >
                      {t.title ? <title>{t.title}</title> : null}
                      {t.label}
                    </text>
                  ))}
                  <g clipPath={`url(#sp-obs-clip-${i})`}>
                    {showFaint ? (
                      <>
                        {hasScores ? (
                          <path d={dots[i]} className="sp-obs-dots" fill="none" />
                        ) : null}
                        <path d={ticks[i]} className="sp-obs-ticks" fill="none" />
                      </>
                    ) : null}
                    {bands && bandColour ? (
                      <ThemeBandMark
                        band={bands.get(l.sourceId)}
                        source={l.sourceId}
                        colour={bandColour}
                        y={top + laneH - 2}
                        xOf={xOf}
                        from={LEFT}
                        to={LEFT + width}
                      />
                    ) : null}
                    {(chapterMarks[i] ?? []).map((m) => (
                      <g key={m.x} data-testid="chapter-mark">
                        <line
                          x1={m.x}
                          x2={m.x}
                          y1={base - 4}
                          y2={base + 8}
                          className="sp-obs-lane__chapter"
                        />
                        {m.text ? (
                          <text x={m.x + 3} y={base + 18} className="sp-obs-lane__sec">
                            {m.text}
                          </text>
                        ) : null}
                      </g>
                    ))}
                  </g>
                </g>
              );
            })}
            {showScale ? (
              <text
                transform={`translate(${CAPTION_W - 8} ${TOP + (lanes.length * laneH) / 2}) rotate(-90)`}
                textAnchor="middle"
                className="sp-obs-lane__caption"
                data-testid="scale-caption"
              >
                {caption}
              </text>
            ) : null}
            {pinLayout.map((m) => {
              const h = hitById.get(m.key)!;
              const p = hitPoint(h);
              if (!p) return null;
              const base = TOP + (p.lane + 1) * laneH - padB;
              const at = props.pointColours ? indexOfChunk(map, h.chunk_id) : -1;
              const fill =
                props.pointColours && at >= 0
                  ? props.pointColours(at)!
                  : colourBy === 'source'
                    ? (colourOfSource.get(h.source_id) ?? sourceColour(0, mapStyle.categories))
                    : rankColour(h.rank, hits.length, theme, mapStyle.stops);
              return (
                <g key={m.key} className="sp-obs-hit" data-testid="lane-hit" data-rank={h.rank}>
                  <line
                    x1={p.x}
                    x2={p.x}
                    y1={base}
                    y2={p.y}
                    className="sp-obs-stem"
                    stroke={fill}
                  />
                  <ResultMarker
                    x={p.x}
                    y={p.y}
                    rank={h.rank}
                    total={hits.length}
                    fill={fill}
                    numbered={m.label && hits.length <= 30}
                  />
                </g>
              );
            })}
            {hovered && hoverPoint ? (
              <StateRing x={hoverPoint.x} y={hoverPoint.y} r={pinRadius(hovered)} kind="hover" />
            ) : null}
            {selected
              ? (() => {
                  const p = hitPoint(selected);
                  return p ? (
                    <StateRing x={p.x} y={p.y} r={pinRadius(selected)} kind="selected" />
                  ) : null;
                })()
              : null}
            {selectedFaint >= 0 && showFaint
              ? (() => {
                  const lane = laneOfSource.get(map.sources[map.sourceIdx[selectedFaint]!]!);
                  if (lane === undefined) return null;
                  const [x, y] = map2d(
                    map.position[selectedFaint]!,
                    hasScores ? plotScores![selectedFaint]! : range.lo,
                    lane,
                    geom,
                  );
                  return <StateRing x={x} y={y} r={6} kind="selected" />;
                })()
              : null}
          </svg>
        </div>
        <svg
          width={size.w}
          height={AXIS_H}
          className="sp-obs-view2d__xaxis"
          aria-hidden="true"
          data-testid="x-axis"
        >
          <defs>
            <marker
              id="sp-obs-arrow"
              viewBox="0 0 8 8"
              refX="7"
              refY="4"
              markerWidth="8"
              markerHeight="8"
              orient="auto"
            >
              <path d="M0 0L8 4L0 8z" className="sp-obs-axis__head" />
            </marker>
          </defs>
          <line
            x1={LEFT}
            y1={AXIS_Y}
            x2={LEFT + width}
            y2={AXIS_Y}
            className="sp-obs-axis__line"
            markerEnd="url(#sp-obs-arrow)"
          />
          {xTicks.map((t) => (
            <g key={t.pos} data-testid="x-tick">
              <line
                x1={xOf(t.pos)}
                x2={xOf(t.pos)}
                y1={AXIS_Y}
                y2={AXIS_Y + 4}
                className="sp-obs-axis__line"
              />
              <text
                x={xOf(t.pos)}
                y={AXIS_Y + 17}
                textAnchor={t.pos <= pan + 0.001 ? 'start' : t.pos >= 0.999 ? 'end' : 'middle'}
                className="sp-obs-axis__label"
              >
                {t.label}
              </text>
            </g>
          ))}
          <text
            x={LEFT + width}
            y={AXIS_Y + 32}
            textAnchor="end"
            className="sp-obs-axis__label sp-obs-axis__title"
            data-testid="x-axis-label"
          >
            Position in the source
          </text>
        </svg>
        {hover && hoverInfo ? (
          <HoverCard info={hoverInfo} x={hover.x} y={hover.y} width={size.w} height={size.h} />
        ) : null}
      </div>
    </div>
  );
});
