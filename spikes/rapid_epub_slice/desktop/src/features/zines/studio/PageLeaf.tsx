// The page turn, drawn: a leaf of the real page faces that bends as it swings about the spine, with shading that moves
// across it and a soft shadow cast on the page below.
//
// The leaf is a row of narrow strips, each hinged on the one before it (nested, `preserve-3d`), and every strip shows
// its slice of the real page on both faces. Each strip's angle and shade are baked into Web Animations keyframes, so the
// whole turn runs on transforms and opacity (compositor-only) and costs nothing on the main thread once it has started.
// Underneath, the page that stays is the old one, so the old spread never vanishes before the leaf has covered it; the
// new spread is already in place beneath, so when the overlay goes away there is nothing to change: no flash, no jump.
import { useLayoutEffect, useRef } from 'react';
import type { CSSProperties } from 'react';
import type { Page } from '../model';
import type { ActiveTurn } from '../pageTurn';
import { slotOf, spreadFor } from '../spread';
import { PageView } from '../render/PageView';
import type { RenderEnv } from '../render/env';

/** Strips across the leaf: more is smoother, and every strip draws a copy of the page. */
export const STRIPS = 8;
/** How far the free edge swings ahead of the hinge at the middle of the turn (degrees, over the whole leaf). */
const BEND = 30;
const SAMPLES = 24;

/** Progress eased: gentle start, quick middle, soft landing. */
export function ease(p: number): number {
  const s = p * p * (3 - 2 * p);
  return 0.55 * s + 0.45 * (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2);
}

/** Hinge angle in degrees, 0 to 180, at eased progress `e`. */
export const hingeAngle = (e: number): number => 180 * e;
/** Relative bend of each strip after the first, at eased progress `e` (zero at both ends, so it lies flat when still). */
export const stripBend = (e: number): number => (BEND / (STRIPS - 1)) * Math.sin(Math.PI * e);

/** Absolute angle of strip k at eased progress e (hinge plus the bends so far), in degrees. */
export function stripAngle(k: number, e: number): number {
  return hingeAngle(e) - k * stripBend(e);
}
/** Shade (0 to 1 of black) on strip k: darkest where it stands edge on to the light, a little more where it bends. */
export function stripShade(k: number, e: number): number {
  const a = (stripAngle(k, e) * Math.PI) / 180;
  const facing = Math.abs(Math.cos(a));
  return Math.min(0.5, 0.3 * (1 - facing) + 0.9 * stripBend(e) * (k / STRIPS) * 0.04);
}

interface Side {
  indices: number[];
  pages: Page[];
}

export function PageLeaf({
  turn,
  pages,
  pageMm,
  env,
  durationMs,
  onDone,
}: {
  turn: ActiveTurn;
  pages: Page[];
  pageMm: { w: number; h: number };
  env: RenderEnv;
  durationMs: number;
  onDone: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const view: RenderEnv = {
    ...env,
    mode: 'view',
    editingId: null,
    renderEditor: undefined,
    onFit: undefined,
  };
  const next = turn.dir === 'next';
  const count = pages.length;
  const from: Side = { indices: spreadFor(turn.from, count), pages };
  const to: Side = { indices: spreadFor(turn.to, count), pages };
  const at = (side: Side, slot: 'left' | 'right') => {
    const i = side.indices.find((n) => slotOf(n) === slot);
    return i === undefined ? undefined : side.pages[i];
  };
  const under = at(from, next ? 'left' : 'right');
  const front = at(from, next ? 'right' : 'left');
  const back = at(to, next ? 'left' : 'right');
  const w = pageMm.w;
  const h = pageMm.h;
  const sw = w / STRIPS;

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const sign = next ? -1 : 1;
    const run: Animation[] = [];
    const strips = [...el.querySelectorAll<HTMLElement>('.zt__strip')];
    const samples = Array.from({ length: SAMPLES + 1 }, (_, i) => i / SAMPLES);
    const opts: KeyframeAnimationOptions = {
      duration: durationMs,
      easing: 'linear',
      fill: 'forwards',
    };
    strips.forEach((s, k) => {
      const transform = samples.map((p) => {
        const e = ease(p);
        // the hinge turns the whole way; every other strip leans ahead of the one before it
        const deg = k === 0 ? sign * hingeAngle(e) : sign * -stripBend(e);
        return { offset: p, transform: `rotateY(${deg.toFixed(3)}deg)` };
      });
      run.push(s.animate(transform, opts));
      for (const shade of s.querySelectorAll<HTMLElement>(':scope > .zt__face > .zt__shade'))
        run.push(
          shade.animate(
            samples.map((p) => ({ offset: p, opacity: stripShade(k, ease(p)).toFixed(3) })),
            opts,
          ),
        );
    });
    const cast = el.querySelector<HTMLElement>('.zt__cast');
    if (cast) {
      run.push(
        cast.animate(
          samples.map((p) => {
            const e = ease(p);
            const theta = (hingeAngle(e) * Math.PI) / 180;
            // the leaf's free edge, measured from the spine along the spread (right of it for next, left for prev)
            const edge = w * Math.cos(theta) * (next ? 1 : -1);
            const reach = 0.14 * w * Math.sin(theta);
            return {
              offset: p,
              transform: `translateX(${(edge + (next ? reach : -reach) - 0.25 * w).toFixed(3)}mm)`,
              opacity: (0.55 * Math.sin(theta) ** 0.8).toFixed(3),
            };
          }),
          opts,
        ),
      );
    }
    const main = run[0];
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      onDone();
    };
    if (main) main.onfinish = finish;
    // A window that is hidden does not run animations: the net under the animation's own end.
    // (An animation someone has paused, a debugger or a test taking a screenshot, is not a missing one: wait for it.)
    const net = window.setInterval(() => {
      if (main?.playState !== 'paused') finish();
    }, durationMs + 300);
    return () => {
      window.clearInterval(net);
      for (const a of run) a.cancel();
    };
    // one turn is one mount (keyed by the turn's id)
  }, []);

  const face = (page: Page | undefined, offsetMm: number, extra = '', last = false) => (
    // each face reaches a hair past its strip, so no seam shows where two strips meet at an angle
    <div
      className={`zt__face ${extra}`}
      style={{ width: `${last ? sw : sw + 0.35}mm`, height: `${h}mm` }}
    >
      <div className="zt__page" style={{ transform: `translateX(${-offsetMm}mm)` }}>
        {page ? (
          <PageView page={page} env={view} />
        ) : (
          <div className="zt__void" style={{ width: `${w}mm`, height: `${h}mm` }} />
        )}
      </div>
      <i className="zt__shade" />
    </div>
  );
  const strip = (k: number): React.ReactNode => {
    // distance from the spine runs k*sw..(k+1)*sw; the front shows the old page from its spine edge outwards, the back
    // (turned over) shows the new page the other way round
    const frontOffset = next ? k * sw : w - (k + 1) * sw;
    const backOffset = next ? w - (k + 1) * sw : k * sw;
    const style: CSSProperties = {
      width: `${sw}mm`,
      height: `${h}mm`,
      transformOrigin: next ? 'left center' : 'right center',
      [next ? 'left' : 'right']: k === 0 ? 0 : '100%',
    };
    return (
      <div className="zt__strip" data-k={k} style={style} key={k}>
        {face(front, frontOffset, 'zt__face--front', k + 1 === STRIPS)}
        {face(back, backOffset, 'zt__face--back', k + 1 === STRIPS)}
        {k + 1 < STRIPS ? strip(k + 1) : null}
      </div>
    );
  };
  return (
    <div
      ref={root}
      className={`zt zt--${turn.dir}`}
      data-testid="page-turn"
      data-dir={turn.dir}
      data-ms={durationMs}
      aria-hidden="true"
      style={{
        width: `${w * 2}mm`,
        height: `${h}mm`,
        perspective: `${w * 7}mm`,
        perspectiveOrigin: '50% 40%',
      }}
    >
      <div
        className="zt__under"
        style={{ width: `${w}mm`, height: `${h}mm`, left: next ? 0 : `${w}mm` }}
      >
        {under ? <PageView page={under} env={view} /> : <div className="zt__void" />}
      </div>
      <div className="zt__castbox">
        <div
          className="zt__cast"
          style={{ width: `${w * 0.5}mm`, left: `${w}mm`, transform: 'translateX(0)', opacity: 0 }}
        />
      </div>
      <div
        className="zt__leaf"
        style={{ width: `${w}mm`, height: `${h}mm`, left: next ? `${w}mm` : 0 }}
      >
        {strip(0)}
      </div>
      <div className="zt__spine" style={{ left: `${w}mm` }} />
    </div>
  );
}
