import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

export interface Size {
  w: number;
  h: number;
}

/** Size of an element (content box); `fallback` until it has been measured (jsdom never measures). */
export function useElementSize(
  ref: RefObject<HTMLElement | null>,
  fallback: Size = { w: 800, h: 520 },
): Size {
  const [size, setSize] = useState<Size>(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 && h > 0) setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Reduced motion: the OS setting or the in-app switch (<html data-motion="reduced">). */
export function prefersReducedMotion(): boolean {
  if (
    typeof document !== 'undefined' &&
    document.documentElement.getAttribute('data-motion') === 'reduced'
  )
    return true;
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
}

export type Theme = 'light' | 'night';

export function useResolvedTheme(): Theme {
  const read = (): Theme =>
    typeof document !== 'undefined' &&
    document.documentElement.getAttribute('data-theme') === 'night'
      ? 'night'
      : 'light';
  const [theme, setTheme] = useState<Theme>(read);
  useEffect(() => {
    const mo = new MutationObserver(() => setTheme(read()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => mo.disconnect();
  }, []);
  return theme;
}

/** Latest value in a ref, for event handlers registered once. */
export function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

let webgl: boolean | undefined;
/** Whether a WebGL context can be created here (false in jsdom and on machines without GL). Cached. */
export function webglAvailable(force?: boolean): boolean {
  if (force !== undefined) webgl = force;
  if (webgl !== undefined) return webgl;
  try {
    const c = document.createElement('canvas');
    webgl = Boolean(c.getContext('webgl2') ?? c.getContext('webgl'));
  } catch {
    webgl = false;
  }
  return webgl;
}

export { lineHeightOf, useTextOverflows } from '../../../ui/useTextOverflows';
