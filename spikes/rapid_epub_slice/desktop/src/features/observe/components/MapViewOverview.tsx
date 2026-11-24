import { Canvas, useThree } from '@react-three/fiber';
import {
  Component,
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as THREE from 'three';
import type { ReactNode } from 'react';
import type { Hit, RegionItem } from '../../../api/types';
import { lightTokens, nightTokens } from '../../../ui/tokens';
import {
  prefersReducedMotion,
  useElementSize,
  useResolvedTheme,
  webglAvailable,
} from '../lib/hooks';
import { firstWords } from '../lib/format';
import type { RegionPresence } from '../lib/presence';
import { indexOfChunk, type MapData } from '../lib/mapData';
import { markerRadius, placeMarkers } from '../lib/markers';
import { hexToRgb01, rankColour, sourceColour } from '../lib/palette';
import {
  centreOf,
  levelForZoom,
  membersOf,
  placeRegionLabels,
  regionAt,
  regionColour,
  regionName,
  type RegionView,
} from '../lib/regions';
import { useMapStyle } from '../lib/useMapStyle';
import type { ColourBy } from '../store';
import { DIM_ALPHA, type PointColours } from '../lib/colourBy';
import { HoverCard, type HoverInfo } from './HoverCard';
import type { MapViewHandle } from './MapView3D';
import { ResultMarker, StateRing } from './ResultMarker';

const PICK_RADIUS = 11;
const MAX_ZOOM = 400;
/** The map fills this share of the view at zoom 1. */
const FIT = 0.92;

// One GL point per passage (not an instanced quad): software GL, which headless Chromium and some office machines
// use, draws 20,000 points in a fraction of the time it takes for 20,000 quads. The circle and the ring of a result
// are drawn in the fragment shader, as in the 3D map.
const VERT = /* glsl */ `
uniform vec2 uRes;
uniform vec2 uCentre;
uniform float uScale;
uniform float uRadius;
uniform float uPx;
attribute vec3 aColor;
attribute float aFlag;
attribute float aAlpha;
varying vec3 vColor;
varying float vFlag;
varying float vAlpha;
void main() {
  vec2 centre = uRes * 0.5 + vec2(position.x - uCentre.x, -(position.y - uCentre.y)) * uScale;
  float r = uRadius;
  if (aFlag > 0.5) r *= 1.7;
  if (aFlag > 1.5) r *= 1.35;
  vColor = aColor;
  vFlag = aFlag;
  vAlpha = aAlpha;
  gl_PointSize = r * 2.0 * uPx;
  gl_Position = vec4(centre.x / uRes.x * 2.0 - 1.0, 1.0 - centre.y / uRes.y * 2.0, 0.0, 1.0);
}`;

const FRAG = /* glsl */ `
uniform vec3 uInk;
uniform vec3 uFocus;
varying vec3 vColor;
varying float vFlag;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord * 2.0 - 1.0);
  float a = 1.0 - smoothstep(0.78, 1.0, d);
  if (a <= 0.0) discard;
  vec3 col = vColor;
  float alpha = vAlpha;
  if (vFlag > 0.5) {
    float ring = smoothstep(0.58, 0.66, d);
    col = mix(col, vFlag > 1.5 ? uFocus : uInk, ring);
    alpha = 1.0;
  }
  gl_FragColor = vec4(col, alpha * a);
}`;

/** What a label adds for a region the filters leave out or thin out. */
export function presenceNote(p: RegionPresence | undefined): string {
  return p?.status === 'absent'
    ? ' · not present'
    : p?.status === 'less'
      ? ' · less than usual'
      : '';
}

/** `absent`, `less` or `empty` (greyed, but too small to judge); undefined when the region is untouched. */
export function presenceOf(p: RegionPresence | undefined): string | undefined {
  return p?.status !== 'present' && p ? p.status : p?.empty ? 'empty' : undefined;
}

export interface MapViewOverviewProps {
  map: MapData;
  regions: RegionView;
  hits: readonly Hit[];
  selectedId: string;
  /** The region whose passages are selected (a region query is showing), or -1. */
  selectedRegion: number;
  colourBy: ColourBy;
  /** Colours by category (a source field or a region): the colour of each point. Wins over `colourBy`. */
  pointColours?: PointColours | null;
  /** 1 for a point the filters leave out: it is drawn faint. */
  dim?: Uint8Array | null;
  /** What the filters leave of each region (see `regionPresence`): empty regions are greyed, flagged ones say so. */
  presence?: ReadonlyMap<number, RegionPresence>;
  onSelect(chunkId: string): void;
  onSelectRegion(region: RegionItem): void;
  onStep(direction: number): void;
  info(chunkId: string): HoverInfo | null;
  onContextRestored?(): void;
}

interface Layer {
  n: number;
  pos: Float32Array;
  colours: Float32Array;
  flags: Float32Array;
  alphas: Float32Array;
  order: Int32Array;
  centre: [number, number];
  scale: number;
  radius: number;
  ink: string;
  focus: string;
}

/** The points: one GL point each, in draw order (faint ones first, results, then the selection on top). */
function Points({
  n,
  pos,
  colours,
  flags,
  alphas,
  order,
  centre,
  scale,
  radius,
  ink,
  focus,
}: Layer) {
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const get = useThree((s) => s.get);
  const { material, uniforms } = useMemo(() => {
    const u = {
      uRes: { value: new THREE.Vector2(1, 1) },
      uCentre: { value: new THREE.Vector2() },
      uScale: { value: 1 },
      uRadius: { value: 3 },
      uPx: { value: 1 },
      uInk: { value: new THREE.Color() },
      uFocus: { value: new THREE.Color() },
    };
    const m = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: u,
      side: THREE.DoubleSide,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    return { material: m, uniforms: u };
  }, []);
  useEffect(() => () => material.dispose(), [material]);
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('aFlag', new THREE.BufferAttribute(new Float32Array(n), 1));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(n), 1));
    return g;
  }, [n]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  useLayoutEffect(() => {
    const aPos = geometry.getAttribute('position') as THREE.BufferAttribute;
    const aCol = geometry.getAttribute('aColor') as THREE.BufferAttribute;
    const aFlag = geometry.getAttribute('aFlag') as THREE.BufferAttribute;
    const aAlpha = geometry.getAttribute('aAlpha') as THREE.BufferAttribute;
    for (let k = 0; k < n; k++) {
      const i = order[k]!;
      (aPos.array as Float32Array)[k * 3] = pos[i * 2]!;
      (aPos.array as Float32Array)[k * 3 + 1] = pos[i * 2 + 1]!;
      (aCol.array as Float32Array).set(colours.subarray(i * 3, i * 3 + 3), k * 3);
      (aFlag.array as Float32Array)[k] = flags[i]!;
      (aAlpha.array as Float32Array)[k] = alphas[i]!;
    }
    aPos.needsUpdate = aCol.needsUpdate = aFlag.needsUpdate = aAlpha.needsUpdate = true;
    invalidate();
  }, [geometry, pos, order, colours, flags, alphas, n, invalidate]);

  // The view goes to the shader and the scene is drawn in the same commit that moves the SVG layers around it.
  useLayoutEffect(() => {
    uniforms.uRes.value.set(size.width, size.height);
    uniforms.uCentre.value.set(centre[0], centre[1]);
    uniforms.uScale.value = scale;
    uniforms.uRadius.value = radius;
    uniforms.uPx.value = get().gl.getPixelRatio();
    uniforms.uInk.value.set(ink);
    uniforms.uFocus.value.set(focus);
    const { gl, scene, camera } = get();
    gl.render(scene, camera);
  }, [size, centre, scale, radius, ink, focus, uniforms, get]);

  return (
    <points geometry={geometry} frustumCulled={false} renderOrder={1}>
      <primitive object={material} attach="material" />
    </points>
  );
}

function isTextTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
}

const pathOf = (xy: Float32Array, closed: boolean): string => {
  let d = '';
  for (let k = 0; k < xy.length; k += 2)
    d += `${k === 0 ? 'M' : 'L'}${xy[k]!.toFixed(4)} ${xy[k + 1]!.toFixed(4)}`;
  return closed ? `${d}Z` : d;
};

/**
 * The Overview: the 2D similarity layout with the regions drawn as outlines under the dots and named on top.
 * WebGL draws the dots (an orthographic view, one GL point per passage, drawn the way the 3D map draws its dots); the outlines are
 * SVG beneath the canvas and the region labels are buttons above it, so both stay crisp and reachable by keyboard.
 */
export const MapViewOverview = forwardRef<MapViewHandle, MapViewOverviewProps>(
  function MapViewOverview(props, ref) {
    const { map, regions, hits, selectedId, selectedRegion, colourBy, onSelect, onStep, info } =
      props;
    const pointColours = props.pointColours ?? null;
    const dim = props.dim ?? null;
    const presence = props.presence;
    const theme = useResolvedTheme();
    const tk = theme === 'night' ? nightTokens : lightTokens;
    const mapStyle = useMapStyle();
    const wrap = useRef<HTMLDivElement>(null);
    const size = useElementSize(wrap);
    const sizeRef = useRef(size);
    sizeRef.current = size;
    const [view, setView] = useState({ x: 0, y: 0, zoom: 1 });
    const viewRef = useRef(view);
    viewRef.current = view;
    const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null);
    const [hoverRegion, setHoverRegion] = useState<{ id: number; x: number; y: number } | null>(
      null,
    );
    const [lost, setLost] = useState(false);
    const n = regions.n;
    const reduced = prefersReducedMotion();
    const level = levelForZoom(view.zoom);

    const fit = (Math.min(size.w, size.h) / 2) * FIT;
    const scale = fit * view.zoom;
    const toScreen = useCallback(
      (x: number, y: number): [number, number] => [
        size.w / 2 + (x - view.x) * scale,
        size.h / 2 - (y - view.y) * scale,
      ],
      [size.w, size.h, view.x, view.y, scale],
    );
    const toWorld = (sx: number, sy: number, v = viewRef.current): [number, number] => {
      const s = (Math.min(sizeRef.current.w, sizeRef.current.h) / 2) * FIT * v.zoom;
      return [v.x + (sx - sizeRef.current.w / 2) / s, v.y - (sy - sizeRef.current.h / 2) / s];
    };

    const resultIdx = useMemo(() => {
      const out: { i: number; hit: Hit }[] = [];
      for (const h of hits) {
        const i = indexOfChunk(map, h.chunk_id);
        if (i >= 0 && i < n) out.push({ i, hit: h });
      }
      return out;
    }, [map, hits, n]);
    const selIdx = selectedId ? indexOfChunk(map, selectedId) : -1;
    const hoverIdx = hover ? indexOfChunk(map, hover.id) : -1;

    /** How many points the filters leave out (drawn faint): the e2e specs read it, since the dots are on a canvas. */
    const dimmedCount = useMemo(() => {
      let c = 0;
      if (dim) for (let i = 0; i < dim.length; i++) if (dim[i]) c++;
      return c;
    }, [dim]);

    const chosen = useMemo(
      () => (selectedRegion >= 0 ? (regions.byId.get(selectedRegion) ?? null) : null),
      [regions, selectedRegion],
    );
    const chosenMembers = useMemo(() => {
      if (!chosen) return null;
      const m = new Uint8Array(n);
      for (const i of membersOf(regions, chosen)) m[i] = 1;
      return m;
    }, [regions, chosen, n]);

    const { order, colours, flags, alphas, flagBytes } = useMemo(() => {
      const colours = new Float32Array(n * 3);
      const flags = new Float32Array(n);
      const alphas = new Float32Array(n);
      const flagBytes = new Uint8Array(n);
      const plain = mapStyle.plain ?? tk['ink-2'];
      const ink = hexToRgb01(plain);
      const baseAlpha = n < 3000 ? 0.8 : 0.55;
      for (let i = 0; i < n; i++) {
        colours.set(
          pointColours
            ? hexToRgb01(pointColours(i)!)
            : colourBy === 'source'
              ? hexToRgb01(sourceColour(map.sourceIdx[i]!, mapStyle.categories))
              : ink,
          i * 3,
        );
        // With a region chosen the rest of the map steps back; the points the filters leave out do too.
        const a = chosenMembers ? (chosenMembers[i] ? 0.9 : 0.16) : baseAlpha;
        alphas[i] = dim && dim[i] ? a * DIM_ALPHA : a;
      }
      const total = hits.length;
      for (const { i, hit } of resultIdx) {
        colours.set(
          hexToRgb01(
            pointColours
              ? pointColours(i)!
              : colourBy === 'source'
                ? sourceColour(map.sourceIdx[i]!, mapStyle.categories)
                : rankColour(hit.rank, total, theme, mapStyle.stops),
          ),
          i * 3,
        );
        flags[i] = 1;
        flagBytes[i] = 1;
        alphas[i] = 1;
      }
      if (selIdx >= 0 && selIdx < n) {
        flags[selIdx] = 2;
        flagBytes[selIdx] = 1;
        alphas[selIdx] = 1;
      }
      const base: number[] = [];
      const mid: number[] = [];
      const top: number[] = [];
      for (let i = 0; i < n; i++) (flags[i] === 0 ? base : flags[i] === 1 ? mid : top).push(i);
      return {
        order: Int32Array.from([...base, ...mid, ...top]),
        colours,
        flags,
        alphas,
        flagBytes,
      };
    }, [
      map,
      regions,
      n,
      hits.length,
      resultIdx,
      selIdx,
      colourBy,
      pointColours,
      dim,
      chosenMembers,
      tk,
      theme,
      mapStyle,
    ]);

    const radius =
      (n <= 1500 ? 5 : n <= 6000 ? 3.5 : 2.5) *
      Math.min(1 + 0.3 * Math.log2(Math.max(view.zoom, 1.5)), 2.6);
    const centre = useMemo<[number, number]>(() => [view.x, view.y], [view.x, view.y]);

    // ------------------------------------------------------------ view actions
    const tween = useRef(0);
    const stopTween = () => {
      if (tween.current) cancelAnimationFrame(tween.current);
      tween.current = 0;
    };
    const animateTo = useCallback(
      (goal: { x: number; y: number; zoom: number }) => {
        stopTween();
        const from = viewRef.current;
        if (reduced) {
          setView(goal);
          return;
        }
        const t0 = performance.now();
        const step = (now: number) => {
          const t = Math.min((now - t0) / 320, 1);
          const e = 1 - Math.pow(1 - t, 3);
          setView(
            t >= 1
              ? goal
              : {
                  x: from.x + (goal.x - from.x) * e,
                  y: from.y + (goal.y - from.y) * e,
                  zoom: from.zoom * Math.pow(goal.zoom / from.zoom, e),
                },
          );
          tween.current = t < 1 ? requestAnimationFrame(step) : 0;
        };
        tween.current = requestAnimationFrame(step);
      },
      [reduced],
    );
    const zoomAt = useCallback((factor: number, at: [number, number]) => {
      setView((v) => {
        const zoom = Math.min(Math.max(v.zoom * factor, 1), MAX_ZOOM);
        if (zoom === v.zoom) return v;
        const s0 = (Math.min(sizeRef.current.w, sizeRef.current.h) / 2) * FIT * v.zoom;
        const s1 = (Math.min(sizeRef.current.w, sizeRef.current.h) / 2) * FIT * zoom;
        const wx = v.x + (at[0] - sizeRef.current.w / 2) / s0;
        const wy = v.y - (at[1] - sizeRef.current.h / 2) / s0;
        return {
          x: wx - (at[0] - sizeRef.current.w / 2) / s1,
          y: wy + (at[1] - sizeRef.current.h / 2) / s1,
          zoom,
        };
      });
    }, []);
    const pan = useCallback((dx: number, dy: number) => {
      setView((v) => {
        const s = (Math.min(sizeRef.current.w, sizeRef.current.h) / 2) * FIT * v.zoom;
        const lim = 1.25;
        return {
          ...v,
          x: Math.min(Math.max(v.x - dx / s, -lim), lim),
          y: Math.min(Math.max(v.y + dy / s, -lim), lim),
        };
      });
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        reset: () => animateTo({ x: 0, y: 0, zoom: 1 }),
        zoomBy: (f: number) => zoomAt(f, [sizeRef.current.w / 2, sizeRef.current.h / 2]),
        focus: (id: string) => {
          const i = indexOfChunk(map, id);
          if (i < 0 || i >= n) return;
          animateTo({
            x: regions.pos[i * 2]!,
            y: regions.pos[i * 2 + 1]!,
            zoom: Math.max(viewRef.current.zoom, 3),
          });
        },
      }),
      [animateTo, zoomAt, map, regions, n],
    );

    // A selection that is off screen (stepping with [ and ], a card clicked in the list) is brought into view.
    useEffect(() => {
      if (selIdx < 0 || selIdx >= n) return;
      const [x, y] = toScreen(regions.pos[selIdx * 2]!, regions.pos[selIdx * 2 + 1]!);
      const m = 28;
      if (x >= m && x <= sizeRef.current.w - m && y >= m && y <= sizeRef.current.h - m) return;
      animateTo({
        x: regions.pos[selIdx * 2]!,
        y: regions.pos[selIdx * 2 + 1]!,
        zoom: Math.max(viewRef.current.zoom, 2),
      });
      // Only a new selection moves the view: moving away afterwards must stay possible.
    }, [selIdx]);
    useEffect(() => stopTween, []);

    // ------------------------------------------------------------ pointer
    const drag = useRef<{ x: number; y: number; travel: number } | null>(null);
    const hoverRaf = useRef(0);
    const localPoint = (e: { clientX: number; clientY: number }): [number, number] => {
      const r = wrap.current!.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const pickPoint = useCallback(
      (at: [number, number]): number => {
        const lim = (PICK_RADIUS * Math.min(Math.max(radius / 2.5, 1), 1.8)) ** 2;
        let best = -1;
        let bestD = lim;
        const pos = regions.pos;
        for (let i = 0; i < n; i++) {
          const sx = size.w / 2 + (pos[i * 2]! - view.x) * scale - at[0];
          const sy = size.h / 2 - (pos[i * 2 + 1]! - view.y) * scale - at[1];
          let d = sx * sx + sy * sy;
          if (flagBytes[i]) d *= 0.5; // results and the selection win over the faint dots around them
          if (chosenMembers && !chosenMembers[i] && !flagBytes[i]) d *= 2;
          if (d < bestD) {
            best = i;
            bestD = d;
          }
        }
        return best;
      },
      [regions, n, size.w, size.h, view.x, view.y, scale, radius, flagBytes, chosenMembers],
    );

    const onPointerDown = (e: React.PointerEvent) => {
      stopTween();
      wrap.current?.focus({ preventScroll: true });
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      drag.current = { x: e.clientX, y: e.clientY, travel: 0 };
      setHover(null);
      setHoverRegion(null);
    };
    const onPointerMove = (e: React.PointerEvent) => {
      const d = drag.current;
      if (d) {
        const dx = e.clientX - d.x,
          dy = e.clientY - d.y;
        d.x = e.clientX;
        d.y = e.clientY;
        d.travel += Math.abs(dx) + Math.abs(dy);
        if (d.travel >= 4) pan(dx, dy);
        return;
      }
      const at = localPoint(e);
      if (hoverRaf.current) cancelAnimationFrame(hoverRaf.current);
      hoverRaf.current = requestAnimationFrame(() => {
        const i = pickPoint(at);
        if (i >= 0) {
          setHover({ id: map.ids[i]!, x: at[0], y: at[1] });
          setHoverRegion(null);
          return;
        }
        setHover(null);
        const [wx, wy] = toWorld(at[0], at[1]);
        const id = regionAt(regions, levelForZoom(viewRef.current.zoom), wx, wy);
        setHoverRegion((h) => (id < 0 ? (h ? null : h) : { id, x: at[0], y: at[1] }));
      });
    };
    const onPointerUp = (e: React.PointerEvent) => {
      const d = drag.current;
      drag.current = null;
      if (!d || d.travel >= 4) return;
      const at = localPoint(e);
      const i = pickPoint(at);
      if (i >= 0) return onSelect(map.ids[i]!);
      const [wx, wy] = toWorld(at[0], at[1]);
      const id = regionAt(regions, levelForZoom(viewRef.current.zoom), wx, wy);
      const r = id >= 0 ? regions.byId.get(id) : undefined;
      if (r) props.onSelectRegion(r);
    };
    const clearHover = () => {
      drag.current = null;
      if (hoverRaf.current) cancelAnimationFrame(hoverRaf.current);
      setHover(null);
      setHoverRegion(null);
    };

    // Wheel: exponential zoom toward the pointer, folded into one update per frame.
    useEffect(() => {
      const el = wrap.current;
      if (!el) return;
      const w = { pending: 0, at: [0, 0] as [number, number], raf: 0 };
      const flush = () => {
        w.raf = 0;
        const ln = w.pending;
        w.pending = 0;
        zoomAt(Math.exp(ln), w.at);
      };
      const wheel = (e: WheelEvent) => {
        e.preventDefault();
        stopTween();
        const r = el.getBoundingClientRect();
        w.at = [e.clientX - r.left, e.clientY - r.top];
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
        w.pending += -e.deltaY * unit * (e.ctrlKey ? 0.006 : 0.0015);
        if (!w.raf) w.raf = requestAnimationFrame(flush);
      };
      el.addEventListener('wheel', wheel, { passive: false });
      return () => {
        el.removeEventListener('wheel', wheel);
        cancelAnimationFrame(w.raf);
      };
    }, [zoomAt]);

    const onKeyDown = (e: React.KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTextTarget(e.target) || e.target !== e.currentTarget) return;
      const step = 60;
      let handled = true;
      stopTween();
      switch (e.key) {
        case 'ArrowLeft':
          pan(step, 0);
          break;
        case 'ArrowRight':
          pan(-step, 0);
          break;
        case 'ArrowUp':
          pan(0, step);
          break;
        case 'ArrowDown':
          pan(0, -step);
          break;
        case '+':
        case '=':
          zoomAt(1.2, [size.w / 2, size.h / 2]);
          break;
        case '-':
          zoomAt(1 / 1.2, [size.w / 2, size.h / 2]);
          break;
        case 'r':
        case 'R':
          animateTo({ x: 0, y: 0, zoom: 1 });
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

    // ------------------------------------------------------------ overlays
    const outlinePaths = useMemo(
      () =>
        (['coarse', 'fine'] as const).map((lv) => ({
          level: lv,
          items: regions.outlines[lv].map((o, k) => ({
            key: `${lv}${k}`,
            o,
            d: pathOf(o.xy, o.closed),
          })),
        })),
      [regions],
    );
    const showing = outlinePaths.find((p) => p.level === level)!.items;
    const outlineColour = (regionId: number): string | undefined => {
      if (colourBy !== 'region') return undefined;
      const r = regions.byId.get(regionId);
      return regionColour(
        regions,
        r?.level === 'fine' ? (r.parent ?? -1) : regionId,
        tk['ink-3'],
        mapStyle.categories,
      );
    };

    const labelItems = useMemo(
      () =>
        regions.regions
          .filter((r) => r.level === level)
          .map((r) => {
            // The mean can fall outside an odd-shaped region: the density peak never does.
            let c = centreOf(regions, r);
            if (regionAt(regions, level, c[0], c[1]) !== r.id)
              c = [
                (r.peak[0] - regions.cx) / regions.half,
                (r.peak[1] - regions.cy) / regions.half,
              ];
            const [x, y] = toScreen(c[0], c[1]);
            return {
              id: r.id,
              x,
              y,
              text: regionName(r) + presenceNote(presence?.get(r.id)),
              size: r.size,
            };
          }),
      [regions, level, toScreen, presence],
    );
    const markers = useMemo(
      () =>
        placeMarkers(
          resultIdx.flatMap(({ i, hit }) => {
            const [x, y] = toScreen(regions.pos[i * 2]!, regions.pos[i * 2 + 1]!);
            return x >= -30 && x <= size.w + 30 && y >= -30 && y <= size.h + 30
              ? [{ key: hit.chunk_id, rank: hit.rank, x, y }]
              : [];
          }),
        ),
      [resultIdx, regions, toScreen, size.w, size.h],
    );
    const labels = useMemo(
      () =>
        placeRegionLabels(
          labelItems,
          size.w,
          size.h,
          markers.map((m) => ({ x: m.x - 12, y: m.y - 12, w: 24, h: 24 })),
        ),
      [labelItems, size.w, size.h, markers],
    );
    const markerPoint = useMemo(
      () => new Map(resultIdx.map(({ i, hit }) => [hit.chunk_id, i])),
      [resultIdx],
    );
    const showNumbers = hits.length <= 30;
    const radiusOf = (i: number): number => {
      const h = hits.find((x) => x.chunk_id === map.ids[i]);
      if (!h) return 6;
      return markerRadius(
        h.rank,
        hits.length,
        markers.find((m) => m.key === h.chunk_id)?.label ?? false,
      );
    };

    const description = `Overview of ${n} passages in ${regions.regions.filter((r) => r.level === 'coarse').length} regions. ${hits.length > 0 ? `${hits.length} results are highlighted.` : 'Run a query to highlight results.'}`;
    const hoverInfo = hover ? info(hover.id) : null;
    const hoveredRegion = hoverRegion ? regions.byId.get(hoverRegion.id) : undefined;
    const selP =
      selIdx >= 0 && selIdx < n
        ? toScreen(regions.pos[selIdx * 2]!, regions.pos[selIdx * 2 + 1]!)
        : null;
    const hoverP =
      hoverIdx >= 0 && hoverIdx !== selIdx && hoverIdx < n
        ? toScreen(regions.pos[hoverIdx * 2]!, regions.pos[hoverIdx * 2 + 1]!)
        : null;
    const onScreen = (p: readonly number[], m = 30) =>
      p[0]! >= -m && p[0]! <= size.w + m && p[1]! >= -m && p[1]! <= size.h + m;

    return (
      <div
        ref={wrap}
        className="sp-obs-ov"
        data-testid="map-overview"
        data-zoom={view.zoom.toFixed(3)}
        data-level={level}
        data-colour={pointColours ? 'category' : colourBy}
        data-dimmed={dimmedCount}
        data-selected-region={selectedRegion}
        data-cursor={hoverRegion ? 'region' : undefined}
        tabIndex={0}
        role="group"
        aria-roledescription="Overview map"
        aria-label={description}
        aria-describedby="sp-obs-ov-help"
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={clearHover}
        onPointerLeave={clearHover}
        onContextMenu={(e) => e.preventDefault()}
      >
        <span id="sp-obs-ov-help" className="sp-sr-only">
          Drag to move the map, scroll to zoom toward the pointer. Arrow keys move, plus and minus
          zoom, R resets, square brackets step through results. Zoomed out the large regions are
          named; zoom in for the smaller ones. Each region name is a button that selects the
          region's passages.
        </span>
        <svg
          className="sp-obs-ov__outlines"
          width={size.w}
          height={size.h}
          aria-hidden="true"
          data-testid="overview-outlines"
        >
          <g
            transform={`translate(${size.w / 2} ${size.h / 2}) scale(${scale} ${-scale}) translate(${-view.x} ${-view.y})`}
          >
            {showing.map(({ key, o, d }) => {
              const picked = o.region === selectedRegion;
              return (
                <path
                  key={key}
                  d={d}
                  vectorEffect="non-scaling-stroke"
                  className="sp-obs-ov__outline"
                  data-testid="region-outline"
                  data-region={o.region}
                  data-density={o.density}
                  data-selected={picked ? 'true' : undefined}
                  data-hover={hoverRegion?.id === o.region ? 'true' : undefined}
                  style={{ stroke: outlineColour(o.region) }}
                />
              );
            })}
          </g>
        </svg>
        <div className="sp-obs-ov__canvas" aria-hidden="true">
          <Canvas
            orthographic
            frameloop="demand"
            dpr={[1, 2]}
            flat
            gl={{ antialias: false, alpha: true, preserveDrawingBuffer: true }}
            onCreated={({ gl }) => {
              gl.setClearColor(0x000000, 0);
              const el = gl.domElement;
              el.addEventListener('webglcontextlost', (e) => {
                e.preventDefault();
                setLost(true);
              });
              el.addEventListener('webglcontextrestored', () => props.onContextRestored?.());
            }}
            resize={{ scroll: false }}
          >
            <Points
              n={n}
              pos={regions.pos}
              colours={colours}
              flags={flags}
              alphas={alphas}
              order={order}
              centre={centre}
              scale={scale}
              radius={radius}
              ink={tk['ink-3']}
              focus={mapStyle.selected ?? tk.focus}
            />
          </Canvas>
        </div>
        <svg className="sp-obs-ov__overlay" width={size.w} height={size.h} aria-hidden="true">
          {markers.map((m) => {
            const i = markerPoint.get(m.key)!;
            const fill = pointColours
              ? pointColours(i)!
              : colourBy === 'source'
                ? sourceColour(map.sourceIdx[i]!, mapStyle.categories)
                : rankColour(m.rank, hits.length, theme, mapStyle.stops);
            return (
              <g key={m.key} className="sp-obs-marker" data-rank={m.rank} data-testid="rank-marker">
                <ResultMarker
                  x={m.x}
                  y={m.y}
                  rank={m.rank}
                  total={hits.length}
                  fill={fill}
                  numbered={m.label && showNumbers}
                />
              </g>
            );
          })}
          {hoverP && onScreen(hoverP) ? (
            <StateRing x={hoverP[0]} y={hoverP[1]} r={radiusOf(hoverIdx)} kind="hover" />
          ) : null}
          {selP && onScreen(selP) ? (
            <StateRing x={selP[0]} y={selP[1]} r={radiusOf(selIdx)} kind="selected" />
          ) : null}
        </svg>
        <div className="sp-obs-ov__labels" data-testid="region-labels">
          {labels.map((l) => {
            const r = regions.byId.get(l.id)!;
            const picked = l.id === selectedRegion;
            return (
              <button
                key={l.id}
                type="button"
                className="sp-obs-ov__label"
                data-testid="region-label"
                data-region={l.id}
                data-level={r.level}
                data-presence={presenceOf(presence?.get(r.id))}
                aria-pressed={picked}
                aria-label={`${l.text}, ${r.size.toLocaleString()} passages. Select them.`}
                style={{ left: l.box.x, top: l.box.y, width: l.box.w, height: l.box.h }}
                onPointerDown={(e) => e.stopPropagation()}
                onPointerUp={(e) => e.stopPropagation()}
                onPointerEnter={() =>
                  setHoverRegion({ id: l.id, x: l.box.x + l.box.w / 2, y: l.box.y + l.box.h })
                }
                onPointerLeave={() => setHoverRegion(null)}
                onClick={() => props.onSelectRegion(r)}
              >
                {l.text}
              </button>
            );
          })}
        </div>
        {hover && hoverInfo ? (
          <HoverCard info={hoverInfo} x={hover.x} y={hover.y} width={size.w} height={size.h} />
        ) : hoverRegion && hoveredRegion ? (
          <HoverCard
            info={regionInfo(hoveredRegion)}
            x={hoverRegion.x}
            y={hoverRegion.y}
            width={size.w}
            height={size.h}
          />
        ) : null}
        {lost ? (
          <div className="sp-obs-fallback sp-obs-glfail" role="status" data-testid="webgl-lost">
            <strong>The Overview lost its graphics connection.</strong>
            <span>It comes back by itself when the graphics driver does.</span>
          </div>
        ) : null}
      </div>
    );
  },
);

class GlBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function NoWebGlOverview() {
  return (
    <div className="sp-obs-fallback" role="status" data-testid="webgl-fallback">
      <strong>The Overview needs WebGL, which is not available here.</strong>
      <span>The Positions view and the passages list show the same results.</span>
    </div>
  );
}

/** What the card over a region says: its name, size and main source, and the passage that stands for it. */
export function regionInfo(r: RegionItem): HoverInfo {
  const source = r.sources[0]?.title;
  return {
    title: regionName(r),
    meta: `${r.size.toLocaleString()} passages${source ? ` · mostly ${source}` : ''}`,
    body: `“${firstWords(r.example.text, 20)}”`,
  };
}

/** The Overview, or the explanation shown when WebGL is missing or fails. */
export const MapViewOverviewGuarded = forwardRef<
  MapViewHandle,
  MapViewOverviewProps & { forceWebgl?: boolean }
>(function MapViewOverviewGuarded(props, ref) {
  const { forceWebgl, ...rest } = props;
  const [epoch, setEpoch] = useState(0);
  if (!webglAvailable(forceWebgl)) return <NoWebGlOverview />;
  return (
    <GlBoundary fallback={<NoWebGlOverview />}>
      <MapViewOverview
        key={epoch}
        ref={ref}
        {...rest}
        onContextRestored={() => setEpoch((e) => e + 1)}
      />
    </GlBoundary>
  );
});
