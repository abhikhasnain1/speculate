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
import type { ReactNode } from 'react';
import * as THREE from 'three';
import type { Hit, RegionItem } from '../../../api/types';
import { lightTokens, nightTokens } from '../../../ui/tokens';
import {
  useElementSize,
  useResolvedTheme,
  prefersReducedMotion,
  webglAvailable,
} from '../lib/hooks';
import {
  NO_KEYS,
  clipSegment,
  dragRotation,
  flyStep,
  lerpCamera,
  lookAt,
  makeView,
  nearestPoints,
  orbit,
  panPixels,
  pickPoint,
  projectPoint,
  qAxisAngle,
  shaderCamera,
  splitHiLo,
  zoomAt,
  type Camera,
  type FlyKeys,
  type Quat,
  type ShaderCamera,
  type Vec3,
} from '../lib/camera3d';
import {
  axisLine,
  axisTint,
  extended,
  AXIS_HIDDEN_HELP,
  GIZMO_HELP,
  gizmoLines,
  HOME_CAM,
  type Poles,
} from '../lib/axis3d';
import { centreOnCentroid, indexOfChunk, type MapData } from '../lib/mapData';
import { markerRadius, placeLabels, placeMarkers } from '../lib/markers';
import { hexToRgb01, rankColour, sourceColour } from '../lib/palette';
import { DIM_ALPHA, type ColourBy, type PointColours } from '../lib/colourBy';
import { HoverCard, type HoverInfo } from './HoverCard';
import { useMapStyle } from '../lib/useMapStyle';
import { ResultMarker, StateRing } from './ResultMarker';
import { blendPositions, easeInOut, POSITION_TWEEN_MS, samePassages, samePositions } from '../lib/positionTween';
import { RegionLabels3D, regionLabelAt, type PlacedRegionLabel } from './RegionLabels3D';
import type { RegionView } from '../lib/regions';
import type { SavedCamera } from '../lib/session';

const PICK_RADIUS = 12;
/** From this zoom on, the nearest neighbours of the hovered and selected passage are labelled. */
export const NEAR_ZOOM = 6;
/** How many neighbours are traced. */
const NEIGHBOURS = 6;

export interface MapViewHandle {
  reset(): void;
  zoomBy(factor: number): void;
  focus(chunkId: string): void;
}

export interface MapView3DProps {
  map: MapData;
  hits: readonly Hit[];
  selectedId: string;
  colourBy: ColourBy;
  showEdges: boolean;
  autoRotate: boolean;
  onToggleRotate(): void;
  onSelect(chunkId: string): void;
  onStep(direction: number): void;
  info(chunkId: string): HoverInfo | null;
  /** One value per point in map order (the score, or the axis value), when the query returned them. */
  allScores?: readonly number[];
  /** The two ends of an axis or arithmetic query: the view draws the axis between them. */
  poles?: Poles | null;
  /** Colours by category (a source field or a region): the colour of each point. Wins over `colourBy`. */
  pointColours?: PointColours | null;
  /** 1 for a point the filters leave out: it is drawn faint. */
  dim?: Uint8Array | null;
  /** The browser gave the graphics context back after losing it: the parent remounts the view. */
  onContextRestored?(): void;
  /** The regions of the 2D layout, when they are ready: they name the map (the dots take their colours from `pointColours`). */
  regions?: RegionView | null;
  /** Region names as labels over the map. */
  showRegions?: boolean;
  /** A click on a region's name on the map: the region is selected, as in the Overview. */
  onSelectRegion?(region: RegionItem): void;
  /** Where the camera was left; used when it was left in this arrangement, otherwise the map opens at home. */
  initialCamera?: SavedCamera | null;
  /** The camera after the person moved it (a moment after they stop), so it can be remembered. */
  onCameraChange?(camera: SavedCamera): void;
}

// The shaders do what `projectPoint` does, in float32: positions arrive as a high and a low part, the camera's target
// is subtracted first (so near points stay exact at any zoom), then rotate, then scale to pixels.
const VERT = /* glsl */ `
uniform vec2 uRes;
uniform mat3 uRot;
uniform vec3 uTHi;
uniform vec3 uTLo;
uniform float uScale;
uniform float uRadius;
attribute vec3 aPos;
attribute vec3 aPosLo;
attribute vec3 aColor;
attribute float aFlag;
attribute float aAlpha;
varying vec2 vUv;
varying vec3 vColor;
varying float vFlag;
varying float vAlpha;
varying float vDepth;
void main() {
  vec3 d = (aPos - uTHi) + (aPosLo - uTLo);
  vec3 p = uRot * d;
  vec2 centre = uRes * 0.5 + vec2(p.x, -p.y) * uScale;
  float z = clamp(p.z, -1.5, 1.5);
  float r = uRadius * (0.9 + z * 0.175);
  if (aFlag > 0.5) r *= 1.7;
  if (aFlag > 1.5) r *= 1.35;
  vUv = position.xy;
  vColor = aColor;
  vFlag = aFlag;
  vAlpha = aAlpha;
  vDepth = z;
  if (abs(centre.x) > 1.0e6 || abs(centre.y) > 1.0e6) {
    gl_Position = vec4(3.0, 3.0, 3.0, 1.0);
    return;
  }
  vec2 px = centre + position.xy * r;
  gl_Position = vec4(px.x / uRes.x * 2.0 - 1.0, 1.0 - px.y / uRes.y * 2.0, 0.0, 1.0);
}`;

const FRAG = /* glsl */ `
uniform vec3 uInk;
uniform vec3 uFocus;
varying vec2 vUv;
varying vec3 vColor;
varying float vFlag;
varying float vAlpha;
varying float vDepth;
void main() {
  float d = length(vUv);
  float a = 1.0 - smoothstep(0.78, 1.0, d);
  if (a <= 0.0) discard;
  vec3 col = vColor;
  float alpha = vAlpha;
  if (vFlag > 0.5) {
    float ring = smoothstep(0.58, 0.66, d);
    col = mix(col, vFlag > 1.5 ? uFocus : uInk, ring);
    alpha = 1.0;
  } else {
    alpha *= clamp(0.78 + vDepth * 0.3, 0.5, 1.0);
  }
  gl_FragColor = vec4(col, alpha * a);
}`;

const EDGE_VERT = /* glsl */ `
uniform vec2 uRes;
uniform mat3 uRot;
uniform vec3 uTHi;
uniform vec3 uTLo;
uniform float uScale;
attribute vec3 positionLo;
varying float vDepth;
void main() {
  vec3 d = (position - uTHi) + (positionLo - uTLo);
  vec3 p = uRot * d;
  vec2 px = uRes * 0.5 + vec2(p.x, -p.y) * uScale;
  gl_Position = vec4(px.x / uRes.x * 2.0 - 1.0, 1.0 - px.y / uRes.y * 2.0, 0.0, 1.0);
  vDepth = clamp(p.z, -1.5, 1.5);
}`;
const EDGE_FRAG = /* glsl */ `
uniform vec3 uInk;
uniform float uAlpha;
varying float vDepth;
void main() {
  gl_FragColor = vec4(uInk, uAlpha * clamp(0.7 + vDepth * 0.4, 0.25, 1.0));
}`;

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

export function NoWebGl() {
  return (
    <div className="sp-obs-fallback" role="status" data-testid="webgl-fallback">
      <strong>The 3D map needs WebGL, which is not available here.</strong>
      <span>The Positions view and the passages list show the same results.</span>
    </div>
  );
}

interface LayerProps {
  map: MapData;
  split: { hi: Float32Array; lo: Float32Array };
  order: Int32Array;
  colours: Float32Array;
  flags: Float32Array;
  alphas: Float32Array;
  shaderCam: ShaderCamera;
  showEdges: boolean;
  edgeAlpha: number;
  radius: number;
  ink: string;
  focus: string;
}

function Layers({
  map,
  split,
  order,
  colours,
  flags,
  alphas,
  shaderCam,
  showEdges,
  edgeAlpha,
  radius,
  ink,
  focus,
}: LayerProps) {
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const get = useThree((s) => s.get);
  const n = map.ids.length;

  // The materials are built here, not from JSX props: R3F copies a `uniforms` prop, so values written to
  // the original object later (camera, size, colours) never reached the shader.
  const { material: pointMaterial, uniforms: pu } = useMemo(() => {
    const uniforms = {
      uRes: { value: new THREE.Vector2(1, 1) },
      uRot: { value: new THREE.Matrix3() },
      uTHi: { value: new THREE.Vector3() },
      uTLo: { value: new THREE.Vector3() },
      uScale: { value: 1 },
      uRadius: { value: 4 },
      uInk: { value: new THREE.Color() },
      uFocus: { value: new THREE.Color() },
    };
    const material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms,
      // The shader flips y to screen space, which reverses the quad's winding: never cull it.
      side: THREE.DoubleSide,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    return { material, uniforms };
  }, []);
  const { material: edgeMaterial, uniforms: eu } = useMemo(() => {
    const uniforms = {
      uRes: { value: new THREE.Vector2(1, 1) },
      uRot: { value: new THREE.Matrix3() },
      uTHi: { value: new THREE.Vector3() },
      uTLo: { value: new THREE.Vector3() },
      uScale: { value: 1 },
      uInk: { value: new THREE.Color() },
      uAlpha: { value: 0.1 },
    };
    const material = new THREE.ShaderMaterial({
      vertexShader: EDGE_VERT,
      fragmentShader: EDGE_FRAG,
      uniforms,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    return { material, uniforms };
  }, []);
  useEffect(
    () => () => {
      pointMaterial.dispose();
      edgeMaterial.dispose();
    },
    [pointMaterial, edgeMaterial],
  );

  const geometry = useMemo(() => {
    const g = new THREE.InstancedBufferGeometry();
    const plane = new THREE.PlaneGeometry(2, 2);
    g.index = plane.index;
    g.setAttribute('position', plane.getAttribute('position'));
    g.setAttribute('uv', plane.getAttribute('uv'));
    g.setAttribute('aPos', new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('aPosLo', new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('aColor', new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('aFlag', new THREE.InstancedBufferAttribute(new Float32Array(n), 1));
    g.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(new Float32Array(n), 1));
    g.instanceCount = n;
    return g;
  }, [n]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  const edgeGeometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const e = showEdges ? map.edges.length : 0;
    const hi = new Float32Array(e * 3);
    const lo = new Float32Array(e * 3);
    for (let j = 0; j < e; j++) {
      const i = map.edges[j]!;
      for (let k = 0; k < 3; k++) {
        hi[j * 3 + k] = split.hi[i * 3 + k]!;
        lo[j * 3 + k] = split.lo[i * 3 + k]!;
      }
    }
    g.setAttribute('position', new THREE.BufferAttribute(hi, 3));
    g.setAttribute('positionLo', new THREE.BufferAttribute(lo, 3));
    return g;
  }, [map, split, showEdges]);
  useEffect(() => () => edgeGeometry.dispose(), [edgeGeometry]);

  // Per-instance data, in draw order (faint points first, results, then the selection on top).
  useLayoutEffect(() => {
    const aPos = geometry.getAttribute('aPos') as THREE.InstancedBufferAttribute;
    const aLo = geometry.getAttribute('aPosLo') as THREE.InstancedBufferAttribute;
    const aCol = geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute;
    const aFlag = geometry.getAttribute('aFlag') as THREE.InstancedBufferAttribute;
    const aAlpha = geometry.getAttribute('aAlpha') as THREE.InstancedBufferAttribute;
    for (let k = 0; k < n; k++) {
      const i = order[k]!;
      (aPos.array as Float32Array).set(split.hi.subarray(i * 3, i * 3 + 3), k * 3);
      (aLo.array as Float32Array).set(split.lo.subarray(i * 3, i * 3 + 3), k * 3);
      (aCol.array as Float32Array).set(colours.subarray(i * 3, i * 3 + 3), k * 3);
      (aFlag.array as Float32Array)[k] = flags[i]!;
      (aAlpha.array as Float32Array)[k] = alphas[i]!;
    }
    aPos.needsUpdate =
      aLo.needsUpdate =
      aCol.needsUpdate =
      aFlag.needsUpdate =
      aAlpha.needsUpdate =
        true;
    invalidate();
  }, [geometry, split, order, colours, flags, alphas, n, invalidate]);

  // Camera, size and colours go to the shaders and the scene is drawn straight away, in the same commit that
  // moves the SVG rank markers, so the two never disagree by a frame.
  useLayoutEffect(() => {
    for (const u of [pu, eu]) {
      u.uRes.value.set(size.width, size.height);
      u.uRot.value.set(
        ...(shaderCam.rot as [
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
        ]),
      );
      u.uTHi.value.set(...shaderCam.tHi);
      u.uTLo.value.set(...shaderCam.tLo);
      u.uScale.value = shaderCam.scale;
      u.uInk.value.set(ink);
    }
    pu.uRadius.value = radius;
    pu.uFocus.value.set(focus);
    eu.uAlpha.value = edgeAlpha;
    const { gl, scene, camera } = get();
    gl.render(scene, camera);
  }, [size, shaderCam, ink, focus, edgeAlpha, radius, pu, eu, get]);

  return (
    <>
      {showEdges && map.edges.length > 0 ? (
        <lineSegments geometry={edgeGeometry} frustumCulled={false} renderOrder={0}>
          <primitive object={edgeMaterial} attach="material" />
        </lineSegments>
      ) : null}
      <mesh geometry={geometry} frustumCulled={false} renderOrder={1}>
        <primitive object={pointMaterial} attach="material" />
      </mesh>
    </>
  );
}

/** Whether a keyboard event comes from something the user types in. */
function isTextTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
}

const FLY_KEY: Record<string, keyof FlyKeys> = {
  w: 'forward',
  s: 'back',
  a: 'left',
  d: 'right',
  e: 'up',
  q: 'down',
};

/** The first words of a passage, short enough to sit beside its dot. */
function shortLabel(info: HoverInfo | null): string {
  if (!info) return 'Passage';
  const cut = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}\u2026` : t);
  const rank = /^#\d+/.exec(info.title)?.[0];
  if (info.body && !/^Click to preview/.test(info.body))
    return `${rank ? `${rank} ` : ''}${cut(info.body, 26)}`;
  const place = info.meta?.split(' \u00b7 ')[0];
  return `${cut(info.title.replace(/^#\d+ \u00b7 /, ''), 18)}${place ? ` \u00b7 ${place}` : ''}`;
}

export const MapView3D = forwardRef<MapViewHandle, MapView3DProps>(function MapView3D(props, ref) {
  const { hits, selectedId, colourBy, showEdges, autoRotate, onSelect, onStep, info } = props;
  const map = useMemo(() => centreOnCentroid(props.map), [props.map]);
  const theme = useResolvedTheme();
  const tk = theme === 'night' ? nightTokens : lightTokens;
  const mapStyle = useMapStyle();
  const wrap = useRef<HTMLDivElement>(null);
  const size = useElementSize(wrap);
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const [cam, setCam] = useState<Camera>(() => {
    const s = props.initialCamera;
    return s && s.layout === props.map.layout
      ? { q: [...s.q], target: [...s.target], zoom: s.zoom }
      : HOME_CAM;
  });
  const startCam = useRef(cam);
  const camRef = useRef(cam);
  camRef.current = cam;
  // The camera is reported once it has rested for a moment, and when the map goes away. The opening camera is not
  // reported (it is what was stored, or home).
  const onCameraChange = useRef(props.onCameraChange);
  onCameraChange.current = props.onCameraChange;
  const layoutRef = useRef(props.map.layout);
  layoutRef.current = props.map.layout;
  const pendingCam = useRef<Camera | null>(null);
  const flushCam = useCallback(() => {
    const c = pendingCam.current;
    pendingCam.current = null;
    if (c)
      onCameraChange.current?.({
        layout: layoutRef.current,
        q: [...c.q],
        target: [...c.target],
        zoom: c.zoom,
      });
  }, []);
  useEffect(() => {
    if (cam === startCam.current) return;
    pendingCam.current = cam;
    const t = setTimeout(flushCam, 500);
    return () => clearTimeout(t);
  }, [cam, flushCam]);
  useEffect(() => flushCam, [flushCam]);
  const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null);
  /** The GPU context was lost (a driver reset, too many contexts): the canvas is dead until it is restored. */
  const [lost, setLost] = useState(false);
  const n = map.ids.length;
  const reduced = prefersReducedMotion();

  // Double-precision positions for every projection; the GPU gets the same numbers as a high and a low float32 part.
  // A new arrangement of the same passages (Group by theme, or the other layout) glides from the old positions.
  const { pos: posD, moving } = usePositionTween(map, reduced);
  const split = useMemo(() => splitHiLo(posD), [posD]);
  const pt = useCallback(
    (i: number): Vec3 => [posD[i * 3]!, posD[i * 3 + 1]!, posD[i * 3 + 2]!],
    [posD],
  );

  const resultIdx = useMemo(() => {
    const out: { i: number; hit: Hit }[] = [];
    for (const h of hits) {
      const i = indexOfChunk(map, h.chunk_id);
      if (i >= 0) out.push({ i, hit: h });
    }
    return out;
  }, [map, hits]);
  const selIdx = selectedId ? indexOfChunk(map, selectedId) : -1;
  const hoverIdx = hover ? indexOfChunk(map, hover.id) : -1;
  const selRef = useRef(selIdx);
  selRef.current = selIdx;

  // The axis of an axis or arithmetic query, placed where the passages nearest each pole sit.
  // In the similarity layout the poles (score centroids) mean nothing in space, so no arrow is drawn there.
  const similar = map.layout === 'umap';
  const axis = useMemo(
    () =>
      props.poles && !similar ? axisLine(posD as unknown as Float32Array, props.allScores) : null,
    [props.poles, props.allScores, posD, similar],
  );

  /** The colour of point `i` when the points are coloured by category (source, a field, a region), else null. */
  const categoryOf = useMemo<PointColours | null>(
    () =>
      props.pointColours ??
      (colourBy === 'source'
        ? (i: number) => sourceColour(map.sourceIdx[i]!, mapStyle.categories)
        : null),
    [props.pointColours, colourBy, map, mapStyle.categories],
  );
  const dim = props.dim ?? null;
  /** How many points the filters leave out (drawn faint): the e2e specs read it, since the dots are on a canvas. */
  const dimmedCount = useMemo(() => {
    let c = 0;
    if (dim) for (let i = 0; i < dim.length; i++) if (dim[i]) c++;
    return c;
  }, [dim]);
  /** The regions behind the 3D region names; a layout that is not this map's (other passage count) draws none. */
  const regionsOk = props.regions && props.regions.n === n ? props.regions : null;
  const { order, colours, flags, alphas, flagBytes } = useMemo(() => {
    const colours = new Float32Array(n * 3);
    const flags = new Float32Array(n);
    const alphas = new Float32Array(n);
    const flagBytes = new Uint8Array(n);
    const ink = hexToRgb01(mapStyle.plain ?? tk['ink-2']);
    const baseAlpha = n < 3000 ? 0.8 : 0.55;
    for (let i = 0; i < n; i++) {
      const c = categoryOf
        ? hexToRgb01(categoryOf(i)!)
        : axis
          ? hexToRgb01(axisTint(props.allScores![i]!, axis.lo, axis.hi, tk['ink-3'], mapStyle.axis))
          : ink;
      colours.set(c, i * 3);
      alphas[i] = dim && dim[i] ? baseAlpha * DIM_ALPHA : baseAlpha;
    }
    const total = hits.length;
    for (const { i, hit } of resultIdx) {
      const c = hexToRgb01(
        categoryOf ? categoryOf(i)! : rankColour(hit.rank, total, theme, mapStyle.stops),
      );
      colours.set(c, i * 3);
      flags[i] = 1;
      flagBytes[i] = 1;
      alphas[i] = 1;
    }
    if (selIdx >= 0) {
      flags[selIdx] = 2;
      flagBytes[selIdx] = 1;
      alphas[selIdx] = 1;
    }
    const base: number[] = [];
    const mid: number[] = [];
    const top: number[] = [];
    for (let i = 0; i < n; i++) (flags[i] === 0 ? base : flags[i] === 1 ? mid : top).push(i);
    return { order: Int32Array.from([...base, ...mid, ...top]), colours, flags, alphas, flagBytes };
  }, [
    map,
    n,
    hits.length,
    resultIdx,
    selIdx,
    categoryOf,
    dim,
    tk,
    theme,
    axis,
    props.allScores,
    mapStyle,
    regionsOk,
  ]);

  const view = useMemo(() => makeView(size.w, size.h, cam), [size, cam]);
  const shaderCam = useMemo(() => shaderCamera(view), [view]);
  /** Points keep a readable size as you close in: a little bigger the deeper the zoom, up to 2.6x. */
  const grow = Math.min(Math.max(1 + 0.3 * Math.log2(Math.max(cam.zoom, 2) / 2), 1), 2.6);
  const viewNow = () => makeView(sizeRef.current.w, sizeRef.current.h, camRef.current);

  // ------------------------------------------------------------ camera actions
  const tween = useRef(0);
  const wheelState = useRef({ pending: 0, at: [0, 0] as [number, number], raf: 0, last: 0 });
  const stopTween = () => {
    if (tween.current) cancelAnimationFrame(tween.current);
    tween.current = 0;
  };
  const animateTo = useCallback(
    (goal: Camera) => {
      stopTween();
      const from = camRef.current;
      if (reduced) {
        setCam(goal);
        return;
      }
      const t0 = performance.now();
      const step = (now: number) => {
        const t = Math.min((now - t0) / 350, 1);
        const e = 1 - Math.pow(1 - t, 3);
        setCam(t >= 1 ? goal : lerpCamera(from, goal, e));
        tween.current = t < 1 ? requestAnimationFrame(step) : 0;
      };
      tween.current = requestAnimationFrame(step);
    },
    [reduced],
  );
  // A new arrangement frames the map afresh: the camera goes home (a plain jump when motion is reduced).
  const shownLayout = useRef(props.map.layout);
  useEffect(() => {
    if (shownLayout.current === props.map.layout) return;
    shownLayout.current = props.map.layout;
    animateTo(HOME_CAM);
  }, [props.map.layout, animateTo]);
  useEffect(() => {
    const w = wheelState.current;
    return () => {
      stopTween();
      cancelAnimationFrame(w.raf);
    };
  }, []);

  /** Turn about the selected point, or the view centre when nothing is selected. */
  const turn = useCallback(
    (dq: Quat) => {
      const i = selRef.current;
      setCam((c) => orbit(c, dq, i >= 0 ? pt(i) : null));
    },
    [pt],
  );

  useImperativeHandle(
    ref,
    () => ({
      reset: () => animateTo(HOME_CAM),
      zoomBy: (f: number) =>
        setCam((c) =>
          zoomAt(
            c,
            f,
            [sizeRef.current.w / 2, sizeRef.current.h / 2],
            sizeRef.current.w,
            sizeRef.current.h,
          ),
        ),
      focus: (id: string) => {
        const i = indexOfChunk(map, id);
        if (i < 0) return;
        const c = camRef.current;
        animateTo({ ...lookAt(c, pt(i)), zoom: Math.max(c.zoom, 1.8) });
      },
    }),
    [animateTo, map, pt],
  );

  // A selection that is off screen (stepping with [ and ], a card clicked in the list) is brought into view.
  useEffect(() => {
    if (selIdx < 0) return;
    const p = pt(selIdx);
    const [x, y] = projectPoint(p, viewNow());
    const m = 28;
    if (x >= m && x <= sizeRef.current.w - m && y >= m && y <= sizeRef.current.h - m) return;
    animateTo(lookAt(camRef.current, p));
    // Only a new selection moves the camera: moving away afterwards must stay possible.
  }, [selIdx]);

  // Auto-rotate (never with reduced motion): turns about the selection, or the middle of the view.
  useEffect(() => {
    if (!autoRotate || reduced) return;
    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = now - last;
      last = now;
      turn(qAxisAngle([0, 1, 0], dt * 0.00035));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [autoRotate, reduced, turn]);

  // ------------------------------------------------------------ pointer
  const drag = useRef<{ x: number; y: number; mode: 'orbit' | 'pan'; travel: number } | null>(null);
  const hoverRaf = useRef(0);
  const localPoint = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = wrap.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const placedRegions = useRef<readonly PlacedRegionLabel[]>([]);
  const pickAt = useCallback(
    (at: [number, number]): string => {
      const radius = PICK_RADIUS * Math.min(Math.max(grow, 1), 1.8);
      const i = pickPoint(posD, viewNow(), at, radius, flagBytes);
      return i >= 0 ? map.ids[i]! : '';
    },
    [map, posD, flagBytes, grow],
  );

  const onPointerDown = (e: React.PointerEvent) => {
    stopTween();
    wheelState.current.pending = 0;
    wrap.current?.focus({ preventScroll: true });
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    drag.current = {
      x: e.clientX,
      y: e.clientY,
      mode: e.button === 2 || e.button === 1 || e.shiftKey ? 'pan' : 'orbit',
      travel: 0,
    };
    setHover(null);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (d) {
      const dx = e.clientX - d.x,
        dy = e.clientY - d.y;
      d.x = e.clientX;
      d.y = e.clientY;
      d.travel += Math.abs(dx) + Math.abs(dy);
      if (d.travel < 4) return;
      if (d.mode === 'orbit') turn(dragRotation(dx, dy));
      else setCam((c) => panPixels(c, dx, dy, makeView(sizeRef.current.w, sizeRef.current.h, c)));
      return;
    }
    const at = localPoint(e);
    if (hoverRaf.current) cancelAnimationFrame(hoverRaf.current);
    hoverRaf.current = requestAnimationFrame(() => {
      const overLabel = props.onSelectRegion && regionLabelAt(placedRegions.current, at[0], at[1]);
      const id = overLabel ? '' : pickAt(at);
      setHover((h) => (id ? { id, x: at[0], y: at[1] } : h ? null : h));
    });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.travel >= 4) return;
    const at = localPoint(e);
    // A region's name is on top of the dots: a click on it picks the region, never the dot behind it.
    const region = regionLabelAt(placedRegions.current, at[0], at[1]);
    if (region && props.onSelectRegion) {
      props.onSelectRegion(region);
      return;
    }
    const id = pickAt(at);
    if (id) onSelect(id);
  };
  const onCancel = () => {
    // The system took the pointer away (touch became a scroll, focus left the window): no drag, no click.
    drag.current = null;
    if (hoverRaf.current) cancelAnimationFrame(hoverRaf.current);
    setHover(null);
  };
  const onLeave = () => {
    if (hoverRaf.current) cancelAnimationFrame(hoverRaf.current);
    setHover(null);
  };

  // Wheel: exponential steps toward the pointer, eased over a few frames (at once with Reduce motion).
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const w = wheelState.current;
    const apply = (ln: number) =>
      setCam((c) => zoomAt(c, Math.exp(ln), w.at, sizeRef.current.w, sizeRef.current.h));
    const frame = (now: number) => {
      const dt = Math.min(now - w.last, 64);
      w.last = now;
      const part = Math.abs(w.pending) < 1e-3 ? w.pending : w.pending * (1 - Math.exp(-dt / 70));
      w.pending -= part;
      apply(part);
      w.raf = Math.abs(w.pending) < 1e-4 ? 0 : requestAnimationFrame(frame);
      if (!w.raf) w.pending = 0;
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      w.at = [e.clientX - r.left, e.clientY - r.top];
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const ln = -e.deltaY * unit * (e.ctrlKey ? 0.006 : 0.0015);
      if (reduced) {
        apply(ln);
        return;
      }
      stopTween();
      w.pending += ln;
      if (!w.raf) {
        w.last = performance.now();
        w.raf = requestAnimationFrame(frame);
      }
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [reduced]);

  // Fly: W/A/S/D and Q/E while the map has the focus, a frame at a time while a key is held.
  const keys = useRef<FlyKeys>({ ...NO_KEYS });
  const flyRaf = useRef(0);
  const startFly = () => {
    if (flyRaf.current) return;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      const k = keys.current;
      if (!Object.values(k).some(Boolean)) {
        flyRaf.current = 0;
        return;
      }
      stopTween();
      setCam((c) => flyStep(c, k, dt, sizeRef.current.w, sizeRef.current.h));
      flyRaf.current = requestAnimationFrame(loop);
    };
    flyRaf.current = requestAnimationFrame(loop);
  };
  const stopFly = () => {
    keys.current = { ...NO_KEYS };
  };
  useEffect(
    () => () => {
      cancelAnimationFrame(flyRaf.current);
      cancelAnimationFrame(hoverRaf.current);
    },
    [],
  );

  const onKeyDown = (e: React.KeyboardEvent) => {
    // Ctrl+R, Ctrl+- and friends belong to the browser and the app, not to the map's single keys.
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (isTextTarget(e.target)) return;
    const fly = FLY_KEY[e.key.toLowerCase()];
    if (fly && !e.shiftKey) {
      e.preventDefault();
      keys.current = { ...keys.current, [fly]: true };
      startFly();
      return;
    }
    const step = 0.15;
    let handled = true;
    // Turning or zooming with the keys takes over from a camera move still under way (a new arrangement's glide home).
    if (e.key.startsWith('Arrow') || e.key === '+' || e.key === '=' || e.key === '-') stopTween();
    switch (e.key) {
      case 'ArrowLeft':
        turn(qAxisAngle([0, 1, 0], -step));
        break;
      case 'ArrowRight':
        turn(qAxisAngle([0, 1, 0], step));
        break;
      case 'ArrowUp':
        turn(qAxisAngle([1, 0, 0], -step));
        break;
      case 'ArrowDown':
        turn(qAxisAngle([1, 0, 0], step));
        break;
      case '+':
      case '=':
        setCam((c) => zoomAt(c, 1.15, [size.w / 2, size.h / 2], size.w, size.h));
        break;
      case '-':
        setCam((c) => zoomAt(c, 1 / 1.15, [size.w / 2, size.h / 2], size.w, size.h));
        break;
      case 'r':
      case 'R':
        animateTo(HOME_CAM);
        break;
      case ' ':
        props.onToggleRotate();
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
  const onKeyUp = (e: React.KeyboardEvent) => {
    const fly = FLY_KEY[e.key.toLowerCase()];
    if (fly) keys.current = { ...keys.current, [fly]: false };
  };

  // ------------------------------------------------------------ overlay
  // The neighbours are the dots that sit nearest in the map itself (what you see beside it), not the kNN graph, whose
  // links can run a long way across the layout.
  const nearOf = useCallback((i: number): number[] => nearestPoints(posD, i, NEIGHBOURS), [posD]);
  const near = cam.zoom >= NEAR_ZOOM;
  const selNbrs = useMemo(() => (selIdx >= 0 ? nearOf(selIdx) : []), [selIdx, nearOf]);
  const hoverNbrs = useMemo(
    () => (near && hoverIdx >= 0 && hoverIdx !== selIdx ? nearOf(hoverIdx) : []),
    [near, hoverIdx, selIdx, nearOf],
  );
  const showNumbers = hits.length <= 30;
  const markerPoint = useMemo(
    () => new Map(resultIdx.map(({ i, hit }) => [hit.chunk_id, i])),
    [resultIdx],
  );
  const onScreen = (p: readonly number[], m = 30) =>
    p[0]! >= -m && p[0]! <= size.w + m && p[1]! >= -m && p[1]! <= size.h + m;
  const markers = useMemo(
    () =>
      placeMarkers(
        resultIdx.flatMap(({ i, hit }) => {
          const p = projectPoint(pt(i), view);
          return onScreen(p) ? [{ key: hit.chunk_id, rank: hit.rank, x: p[0], y: p[1] }] : [];
        }),
      ),
    [resultIdx, view, pt],
  );
  const regionBlocked = useMemo(
    () => markers.map((m) => ({ x: m.x - 12, y: m.y - 12, w: 24, h: 24 })),
    [markers],
  );
  const axisDraw = useMemo(() => {
    if (!axis || !props.poles) return null;
    const e = extended(axis);
    const a = projectPoint(e.from, view);
    const b = projectPoint(e.to, view);
    const seg = clipSegment([a[0], a[1]], [b[0], b[1]], size.w, size.h, 60);
    return { a, b, seg };
  }, [axis, props.poles, view, size.w, size.h]);

  const radiusOf = (i: number): number => {
    const h = hits.find((x) => x.chunk_id === map.ids[i]);
    if (!h) return 6;
    return markerRadius(
      h.rank,
      hits.length,
      markers.find((m) => m.key === h.chunk_id)?.label ?? false,
    );
  };
  const traced = useMemo(() => {
    // Lines from the selected (always) and hovered (close up) passage to their neighbours, labels close up.
    const groups: { from: number; to: number[]; lines: boolean }[] = [];
    if (selIdx >= 0) groups.push({ from: selIdx, to: selNbrs, lines: true });
    if (hoverIdx >= 0 && hoverIdx !== selIdx && near)
      groups.push({ from: hoverIdx, to: hoverNbrs, lines: true });
    const segs: { key: string; a: [number, number]; b: [number, number] }[] = [];
    const pts = new Map<number, [number, number]>();
    for (const g of groups) {
      const a = projectPoint(pt(g.from), view);
      for (const j of g.to) {
        const b = projectPoint(pt(j), view);
        const c = clipSegment([a[0], a[1]], [b[0], b[1]], size.w, size.h);
        if (c) segs.push({ key: `${g.from}-${j}`, a: c.a, b: c.b });
        if (onScreen(b, 0) && near) pts.set(j, [b[0], b[1]]);
      }
    }
    return { segs, pts };
  }, [selIdx, hoverIdx, selNbrs, hoverNbrs, near, view, pt]);
  const labels = useMemo(() => {
    if (!near) return [];
    const focusPts = [selIdx, hoverIdx].filter((i) => i >= 0).map((i) => projectPoint(pt(i), view));
    const blocked = [
      ...focusPts.map((p) => ({ x: p[0] - 16, y: p[1] - 16, w: 32, h: 32 })),
      ...markers.map((m) => ({ x: m.x - 12, y: m.y - 12, w: 24, h: 24 })),
    ];
    const items = [...traced.pts.entries()]
      .map(([j, p]) => ({
        key: map.ids[j]!,
        x: p[0],
        y: p[1],
        text: shortLabel(info(map.ids[j]!)),
        d: Math.min(...focusPts.map((f) => (f[0] - p[0]) ** 2 + (f[1] - p[1]) ** 2)),
      }))
      .sort((a, b) => a.d - b.d);
    return placeLabels(items, size.w, size.h, blocked);
  }, [near, traced, view, markers, selIdx, hoverIdx]);

  const description = `3D map of ${n} passages. ${hits.length > 0 ? `${hits.length} query results are highlighted.` : 'Run a query to highlight results.'}${props.poles && !similar ? ` An arrow runs from ${props.poles.negative} to ${props.poles.positive}.` : ''}`;
  const hoverInfo = hover ? info(hover.id) : null;
  const selP = selIdx >= 0 ? projectPoint(pt(selIdx), view) : null;
  const hoverP = hoverIdx >= 0 && hoverIdx !== selIdx ? projectPoint(pt(hoverIdx), view) : null;

  return (
    <div
      ref={wrap}
      className="sp-obs-view3d"
      data-testid="map-3d"
      data-layout={map.layout}
      data-colour={categoryOf ? 'category' : colourBy}
      data-dimmed={dimmedCount}
      data-moving={moving}
      data-zoom={cam.zoom}
      data-quat={cam.q.map((v) => v.toFixed(6)).join(',')}
      data-target={cam.target.map((v) => v.toPrecision(15)).join(',')}
      tabIndex={0}
      role="group"
      aria-roledescription="3D map"
      aria-label={description}
      aria-describedby="sp-obs-3d-help"
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onBlur={stopFly}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onCancel}
      onPointerLeave={onLeave}
      onContextMenu={(e) => e.preventDefault()}
    >
      <span id="sp-obs-3d-help" className="sp-sr-only">
        Drag to turn the map freely, Shift-drag or right-drag to pan, scroll to zoom toward the
        pointer. W and S move in and out, A and D move left and right, Q and E move down and up.
        Arrow keys turn, plus and minus zoom, R resets, Space spins, square brackets step through
        results. Close up, the nearest neighbours of the selected or hovered passage are labelled.
        The passages list holds the same results and works with arrow keys.
      </span>
      <div className="sp-obs-view3d__canvas" aria-hidden="true">
        <Canvas
          frameloop="demand"
          dpr={[1, 2]}
          flat
          gl={{ antialias: true, alpha: true, preserveDrawingBuffer: true }}
          onCreated={({ gl }) => {
            gl.setClearColor(0x000000, 0);
            const el = gl.domElement;
            el.addEventListener('webglcontextlost', (e) => {
              e.preventDefault(); // asks the browser to try to restore it
              setLost(true);
            });
            el.addEventListener('webglcontextrestored', () => props.onContextRestored?.());
          }}
          resize={{ scroll: false }}
        >
          <Layers
            map={map}
            split={split}
            order={order}
            colours={colours}
            flags={flags}
            alphas={alphas}
            shaderCam={shaderCam}
            showEdges={showEdges && !moving}
            edgeAlpha={n <= 300 ? 0.2 : n <= 2000 ? 0.12 : n <= 8000 ? 0.07 : 0.045}
            radius={(n <= 1500 ? 5 : n <= 6000 ? 3.5 : 2.5) * grow}
            ink={tk['ink-3']}
            focus={mapStyle.selected ?? tk.focus}
          />
        </Canvas>
      </div>
      <svg className="sp-obs-view3d__overlay" width={size.w} height={size.h} aria-hidden="true">
        <defs>
          <marker
            id="sp-obs-axis3d-head"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="9"
            markerHeight="9"
            orient="auto"
          >
            <path d="M0 0L10 5L0 10z" className="sp-obs-axis3d__head" />
          </marker>
        </defs>
        {axisDraw && props.poles ? (
          <g data-testid="axis-3d" className="sp-obs-axis3d">
            {axisDraw.seg ? (
              <line
                x1={axisDraw.seg.a[0]}
                y1={axisDraw.seg.a[1]}
                x2={axisDraw.seg.b[0]}
                y2={axisDraw.seg.b[1]}
                className="sp-obs-axis3d__line"
                markerEnd={axisDraw.seg.clippedEnd ? undefined : 'url(#sp-obs-axis3d-head)'}
              />
            ) : null}
            <PoleLabel
              at={axisDraw.a}
              away={axisDraw.b}
              text={props.poles.negative}
              width={size.w}
              height={size.h}
              role="negative"
            />
            <PoleLabel
              at={axisDraw.b}
              away={axisDraw.a}
              text={props.poles.positive}
              width={size.w}
              height={size.h}
              role="positive"
            />
          </g>
        ) : null}
        {props.showRegions && regionsOk ? (
          <RegionLabels3D
            regions={regionsOk}
            pos={posD}
            view={view}
            zoom={cam.zoom}
            width={size.w}
            height={size.h}
            blocked={regionBlocked}
            placedRef={placedRegions}
          />
        ) : null}
        {traced.segs.map((s) => (
          <line
            key={s.key}
            x1={s.a[0]}
            y1={s.a[1]}
            x2={s.b[0]}
            y2={s.b[1]}
            className="sp-obs-nbr"
            data-testid="nbr-line"
          />
        ))}
        {near
          ? [...traced.pts.entries()].map(([j, p]) => (
              <circle
                key={j}
                cx={p[0]}
                cy={p[1]}
                r={5 + Math.min(grow, 2)}
                className="sp-obs-nbr__pt"
                data-testid="nbr-point"
              />
            ))
          : null}
        {markers.map((m) => {
          const i = markerPoint.get(m.key)!;
          const fill = categoryOf
            ? categoryOf(i)!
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
        {labels.map((l) => (
          <text
            key={l.key}
            x={l.tx}
            y={l.ty}
            dy="0.35em"
            textAnchor={l.anchor}
            className="sp-obs-nbr__label"
            data-testid="nbr-label"
          >
            {l.text}
          </text>
        ))}
      </svg>
      {similar ? (
        props.poles ? (
          <div
            className="sp-obs-layoutnote"
            data-testid="axis-hidden-note"
            title={AXIS_HIDDEN_HELP}
            aria-label={AXIS_HIDDEN_HELP}
          >
            No axis arrow in this arrangement
          </div>
        ) : null
      ) : (
        <Gizmo q={cam.q} />
      )}
      {hover && hoverInfo ? (
        <HoverCard info={hoverInfo} x={hover.x} y={hover.y} width={size.w} height={size.h} />
      ) : null}
      {lost ? (
        <div className="sp-obs-fallback sp-obs-glfail" role="status" data-testid="webgl-lost">
          <strong>The 3D map lost its graphics connection.</strong>
          <span>
            It comes back by itself when the graphics driver does. The Positions view and the
            passages list still work.
          </span>
        </div>
      ) : null}
    </div>
  );
});

/**
 * The map's positions in double precision. When the map is replaced by another arrangement of the same passages the
 * positions glide from the old to the new ones (at once with Reduce motion), `moving` meanwhile.
 */
function usePositionTween(map: MapData, reduced: boolean): { pos: Float64Array; moving: boolean } {
  const target = useMemo(() => map.pos64 ?? Float64Array.from(map.pos), [map]);
  const [shown, setShown] = useState(target);
  const [moving, setMoving] = useState(false);
  const shownRef = useRef(target);
  const lastMap = useRef(map);
  const goal = useRef(target);
  const raf = useRef(0);
  useLayoutEffect(() => {
    const prev = lastMap.current;
    if (prev === map) return;
    lastMap.current = map;
    // The same positions again (the edges arriving, say): nothing moves, and a glide under way carries on.
    if (samePositions(goal.current, target) && samePassages(prev.ids, map.ids)) {
      goal.current = target;
      if (!raf.current) {
        shownRef.current = target;
        setShown(target);
      }
      return;
    }
    goal.current = target;
    cancelAnimationFrame(raf.current);
    raf.current = 0;
    const from = shownRef.current;
    if (reduced || from.length !== target.length || !samePassages(prev.ids, map.ids)) {
      shownRef.current = target;
      setShown(target);
      setMoving(false);
      return;
    }
    const start = Float64Array.from(from);
    const t0 = performance.now();
    setMoving(true);
    const step = (now: number) => {
      const t = Math.min((now - t0) / POSITION_TWEEN_MS, 1);
      const next = t >= 1 ? goal.current : blendPositions(start, goal.current, easeInOut(t));
      shownRef.current = next;
      setShown(next);
      if (t < 1) raf.current = requestAnimationFrame(step);
      else {
        raf.current = 0;
        setMoving(false);
      }
    };
    raf.current = requestAnimationFrame(step);
  }, [map, target, reduced]);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  return { pos: shown.length === target.length ? shown : target, moving };
}

/** Chooses between the WebGL view and the explanation shown when WebGL is missing or fails. */
export const MapView3DGuarded = forwardRef<
  MapViewHandle,
  MapView3DProps & { forceWebgl?: boolean }
>(function MapView3DGuarded(props, ref) {
  const { forceWebgl, ...rest } = props;
  // A restored context needs a fresh scene (the GPU buffers are gone): remount the view.
  const [epoch, setEpoch] = useState(0);
  if (!webglAvailable(forceWebgl)) return <NoWebGl />;
  return (
    <GlBoundary fallback={<NoWebGl />}>
      <MapView3D key={epoch} ref={ref} {...rest} onContextRestored={() => setEpoch((e) => e + 1)} />
    </GlBoundary>
  );
});

/** A pole's name at its end of the axis, pushed outward along the line and kept inside the view. */
function PoleLabel({
  at,
  away,
  text,
  width,
  height,
  role,
}: {
  at: readonly [number, number, number];
  away: readonly [number, number, number];
  text: string;
  width: number;
  height: number;
  role: 'negative' | 'positive';
}) {
  const label = text.length > 28 ? `${text.slice(0, 27)}\u2026` : text;
  const dx = at[0] - away[0];
  const dy = at[1] - away[1];
  const len = Math.hypot(dx, dy) || 1;
  const textW = label.length * 7.4 + 12;
  let x = at[0] + (dx / len) * 12;
  let y = at[1] + (dy / len) * 12;
  const anchor = dx >= 0 ? 'start' : 'end';
  // keep the whole label on screen
  const left = anchor === 'start' ? x : x - textW;
  if (left < 6) x += 6 - left;
  if (left + textW > width - 6) x -= left + textW - (width - 6);
  y = Math.min(Math.max(y, 14), height - 10);
  return (
    <text
      x={x}
      y={y}
      dy="0.35em"
      textAnchor={anchor}
      className={`sp-obs-axis3d__label sp-obs-axis3d__label--${role}`}
      data-testid="axis-pole"
      data-pole={role}
    >
      {label}
    </text>
  );
}

/**
 * The small triad in the corner: it turns with the map. Its three lines are the map's main directions of difference
 * (1 is the largest), so it has an accessible name and a hover note saying so.
 */
function Gizmo({ q }: { q: Quat }) {
  const c = 44;
  return (
    <div
      className="sp-obs-gizmo"
      data-testid="gizmo"
      role="img"
      aria-label={GIZMO_HELP}
      title={GIZMO_HELP}
    >
      <svg width={c * 2} height={c * 2} aria-hidden="true">
        {gizmoLines(q, 30).map(({ label, dx, dy, length }) => (
          <g key={label}>
            <line
              x1={c}
              y1={c}
              x2={c + dx}
              y2={c + dy}
              className="sp-obs-gizmo__line"
              data-testid="gizmo-line"
              data-length={length.toFixed(1)}
            />
            <text
              x={c + dx + (dx >= 0 ? 4 : -4)}
              y={c + dy}
              dy="0.35em"
              textAnchor={dx >= 0 ? 'start' : 'end'}
              className="sp-obs-gizmo__label"
            >
              {label}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}
