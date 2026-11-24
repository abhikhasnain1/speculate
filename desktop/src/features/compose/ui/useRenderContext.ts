import { useEffect, useState } from 'react';
import { luminance, parseColor, toHex } from '../../../ui/color';
import { LIGHT_CONTEXT, NIGHT_CONTEXT } from '../effects/types';
import type { RenderContext } from '../effects/types';

/**
 * The ground the sheet sits on, read from the `--sheet` token as the app theme computes it, so the effects maths always
 * agrees with the paper that is on screen. The fixed contexts only stand in where there is no document to ask.
 */
export function readRenderContext(root?: Element): RenderContext {
  if (typeof document === 'undefined') return LIGHT_CONTEXT;
  const el = root ?? document.documentElement;
  const raw = getComputedStyle(el).getPropertyValue('--sheet').trim();
  try {
    if (raw) {
      const c = parseColor(raw);
      return { ground: toHex(c), blend: luminance(c) < 0.18 ? 'screen' : 'multiply' };
    }
  } catch {
    /* an unparseable token falls through to the theme's own context */
  }
  const night =
    el.getAttribute('data-theme') === 'night' || el.getAttribute('data-resolved-theme') === 'night';
  return night ? NIGHT_CONTEXT : LIGHT_CONTEXT;
}

function same(a: RenderContext, b: RenderContext): boolean {
  return a.ground === b.ground && a.blend === b.blend;
}

/** The ground the sheet sits on, from the app theme. Zines pass their own paper instead. */
export function useRenderContext(): RenderContext {
  const [ctx, setCtx] = useState<RenderContext>(readRenderContext);
  useEffect(() => {
    const root = document.documentElement;
    const update = () =>
      setCtx((cur) => {
        const next = readRenderContext(root);
        return same(cur, next) ? cur : next;
      });
    const obs = new MutationObserver(update);
    obs.observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-resolved-theme'] });
    update();
    return () => obs.disconnect();
  }, []);
  return ctx;
}
