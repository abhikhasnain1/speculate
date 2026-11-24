// A page at trim size, in millimetres. Scaling for screen is done by the caller with CSS `transform: scale`, so the
// layout (and therefore auto-fit) is identical on screen, in thumbnails and in the PDF.
import { memo, useContext, useMemo } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { Page } from '../model';
import { byZ, isInk } from '../model';
import { useAsset } from '../assets';
import { assetPath } from '../api';
import { catalogueMap, hexRgb, inkRgb } from '../riso';
import type { Catalogue } from '../riso';
import { FrameView } from './FrameView';
import { PagesContext } from './linked';
import { RenderEnvContext, colourOf, groundOf, makeEnv } from './env';
import type { RenderEnv } from './env';
import './render.css';

function Background({ page, env }: { page: Page; env: RenderEnv }) {
  const bg = page.background;
  const path =
    bg.asset_id && !env.layer
      ? assetPath(bg.asset_id, { maxEdge: env.mode === 'thumb' ? 400 : 2400 })
      : null;
  const asset = useAsset(path);
  const colour = bg.color ? colourOf(env, bg.color) : null;
  return (
    <>
      {colour ? <div className="zp__bg" style={{ background: colour }} /> : null}
      {asset ? (
        <img
          className="zp__bg zp__bgimg"
          src={asset.url}
          alt=""
          style={{ objectFit: bg.fit }}
          draggable={false}
        />
      ) : null}
    </>
  );
}

export interface PageViewProps {
  page: Page;
  env: RenderEnv;
  className?: string;
  style?: CSSProperties;
  /** Overlay children (selection chrome, guides) drawn on top in page coordinates. */
  children?: ReactNode;
  pageIndex?: number;
}

export const PageView = memo(function PageView({
  page,
  env,
  className,
  style,
  children,
  pageIndex,
}: PageViewProps) {
  const ground = env.layer ? 'transparent' : groundOf(env);
  // a page drawn on its own (a cover, a thumbnail) still sees its own frames, so a Context frame finds its composition
  const outer = useContext(PagesContext);
  const alone = useMemo(() => [page], [page]);
  const frames = useMemo(
    () => byZ(page.frames).filter((f) => !f.hidden && !env.skip?.has(f.id)),
    [page.frames, env.skip],
  );
  return (
    <RenderEnvContext.Provider value={env}>
      <PagesContext.Provider value={outer ?? alone}>
        <div
          className={`zp ${className ?? ''}`}
          data-page-id={page.id}
          data-page-index={pageIndex}
          data-mode={env.mode}
          data-layer={env.layer?.ink}
          data-layer-kind={env.layer?.kind}
          style={
            {
              width: `${env.pageW}mm`,
              height: `${env.pageH}mm`,
              '--u': `${env.pageW / 100}mm`,
              background: ground,
              ...style,
            } as CSSProperties
          }
        >
          <Background page={page} env={env} />
          {frames.map((f) => (
            <FrameView key={f.id} frame={f} />
          ))}
          {children}
        </div>
      </PagesContext.Provider>
    </RenderEnvContext.Provider>
  );
});

/** SVG filters that turn a greyscale density picture into one ink's colour with alpha = density. Render once per document. */
export function InkLayerFilters({ inks, cat }: { inks: readonly string[]; cat?: Catalogue }) {
  const c = cat ?? catalogueMap();
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true" focusable="false">
      <defs>
        {inks.map((ink) => {
          const [r, g, b] = inkRgb(ink, 100, '#FFFFFF', c).map((v) => v / 255) as [
            number,
            number,
            number,
          ];
          return (
            <filter
              key={ink}
              id={`zr-ink-${ink}`}
              colorInterpolationFilters="sRGB"
              x="0"
              y="0"
              width="100%"
              height="100%"
            >
              <feColorMatrix
                type="matrix"
                values={`0 0 0 0 ${r}  0 0 0 0 ${g}  0 0 0 0 ${b}  -0.299 -0.587 -0.114 0 1`}
              />
            </filter>
          );
        })}
      </defs>
    </svg>
  );
}

export interface RisoPreviewProps {
  page: Page;
  env: RenderEnv;
  /** Per-ink offsets in mm (misregistration). */
  offsets: { x: number; y: number }[];
  grain: number;
  className?: string;
}

/**
 * The riso preview of a page: the paper, then one layer per ink drawn on its own and multiplied over the paper, so
 * overlaps mix like real ink. Purely visual: it never touches the zine.
 */
export function RisoPagePreview({ page, env, offsets, grain, className }: RisoPreviewProps) {
  const inks = env.riso.inks;
  const [pr, pg, pb] = hexRgb(env.riso.paper);
  return (
    <div
      className={`zr ${className ?? ''}`}
      style={{
        width: `${env.pageW}mm`,
        height: `${env.pageH}mm`,
        background: `rgb(${pr} ${pg} ${pb})`,
      }}
      data-riso-preview=""
    >
      {inks.map((ink, i) => {
        const o = offsets[i] ?? { x: 0, y: 0 };
        const layerEnv: RenderEnv = {
          ...env,
          layer: { ink, kind: 'preview', inks, halftone: true },
          mode: env.mode === 'edit' ? 'view' : env.mode,
        };
        return (
          <div
            key={ink}
            className="zr__layer"
            data-ink={ink}
            style={{ transform: `translate(${o.x}mm, ${o.y}mm)`, mixBlendMode: 'multiply' }}
          >
            <PageView page={page} env={layerEnv} />
          </div>
        );
      })}
      {grain > 0 ? <Grain amount={grain} /> : null}
    </div>
  );
}

/** The grain recipe, shared by the page preview and the thumbnails so they look alike. */
function GrainFilter({ id }: { id: string }) {
  return (
    <filter id={id} x="0" y="0" width="100%" height="100%">
      <feTurbulence
        type="fractalNoise"
        baseFrequency="0.9"
        numOctaves="2"
        seed="7"
        stitchTiles="stitch"
      />
      <feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 -1.6 1.2" />
    </filter>
  );
}

function Grain({ amount }: { amount: number }) {
  // Static noise (no animation, so reduced-motion safe) multiplied over the solid areas.
  return (
    <svg
      className="zr__grain"
      width="100%"
      height="100%"
      preserveAspectRatio="none"
      aria-hidden="true"
      style={{ opacity: amount }}
    >
      <GrainFilter id="zr-grain" />
      <rect width="100%" height="100%" filter="url(#zr-grain)" />
    </svg>
  );
}

const THUMB_GRAIN_ID = 'zr-grain-thumb';

/** The one grain filter every thumbnail uses. Mount it once, next to the thumbnails (not once per thumbnail). */
export function ThumbGrainDefs() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true" focusable="false">
      <defs>
        <GrainFilter id={THUMB_GRAIN_ID} />
      </defs>
    </svg>
  );
}

/** Grain over one thumbnail. Needs a `ThumbGrainDefs` on the page. */
export function ThumbGrain({ amount }: { amount: number }) {
  return (
    <svg
      className="zr__grain"
      width="100%"
      height="100%"
      preserveAspectRatio="none"
      aria-hidden="true"
      data-testid="thumb-grain"
      style={{ opacity: amount }}
    >
      <rect width="100%" height="100%" filter={`url(#${THUMB_GRAIN_ID})`} />
    </svg>
  );
}

export { makeEnv, isInk };
