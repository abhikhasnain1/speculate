import { createContext, useContext } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { Colour, RisoSettings, TextFrame } from '../model';
import { DEFAULT_PAPER, isInk } from '../model';
import { catalogueMap, inkRgb, rgbHex, toInkColour } from '../riso';
import type { Catalogue } from '../riso';

/** One ink's layer when a page is drawn plate by plate (riso preview, separations). */
export interface Layer {
  ink: string;
  /** preview: the ink's colour, multiplied over the paper. separation: black at the tint, for a plate. */
  kind: 'preview' | 'separation';
  inks: string[];
  halftone: boolean;
}
export type RenderMode = 'edit' | 'view' | 'thumb' | 'print';

export interface FitInfo {
  size: number;
  overflow: boolean;
  auto: boolean;
}
export interface RenderEnv {
  zineId: string;
  pageW: number;
  pageH: number;
  riso: RisoSettings;
  cat: Catalogue;
  layer: Layer | null;
  mode: RenderMode;
  editingId?: string | null;
  renderEditor?: (frame: TextFrame, style: CSSProperties) => ReactNode;
  onFit?: (frameId: string, info: FitInfo) => void;
  /** Studio only: point a frame at a newer revision of its variant (one undoable edit). */
  onUpdateRevision?: (frameId: string, revision: number) => void;
  /** Studio only: take a frame off its page (the way out of a pinned poem that no longer exists). */
  onRemoveFrame?: (frameId: string) => void;
  /** Frame ids to leave out (e.g. the frame being edited in an overlay). */
  skip?: ReadonlySet<string>;
}

export const NO_RISO: RisoSettings = { enabled: false, inks: [], paper: DEFAULT_PAPER };

export function makeEnv(
  partial: Partial<RenderEnv> & { zineId: string; pageW: number; pageH: number },
): RenderEnv {
  return {
    riso: NO_RISO,
    cat: catalogueMap(),
    layer: null,
    mode: 'view',
    ...partial,
  };
}

export const RenderEnvContext = createContext<RenderEnv | null>(null);
export function useRenderEnv(): RenderEnv {
  const e = useContext(RenderEnvContext);
  if (!e) throw new Error('RenderEnvContext is missing');
  return e;
}

export function defaultInk(env: RenderEnv): Colour {
  return env.riso.enabled && env.riso.inks[0] ? { ink: env.riso.inks[0], tint: 100 } : '#111111';
}

/** The ground behind everything: the riso paper, or white. */
export function groundOf(env: RenderEnv): string {
  return env.riso.enabled ? env.riso.paper : '#ffffff';
}

/**
 * CSS colour for a stored colour in this environment. On a plate layer, only the layer's ink shows (preview: the ink at
 * its tint over white, to be multiplied onto the paper; separation: black at the tint).
 */
export function colourOf(
  env: RenderEnv,
  c: Colour | null | undefined,
  fallback: Colour | null = null,
): string {
  const value = c ?? fallback;
  if (value === null) return 'transparent';
  const layer = env.layer;
  if (!layer) {
    if (isInk(value)) {
      const [r, g, b] = inkRgb(value.ink, value.tint, groundOf(env), env.cat);
      return rgbHex(r, g, b);
    }
    return value;
  }
  const ink = toInkColour(value, layer.inks, env.riso.paper, env.cat);
  if (ink.ink !== layer.ink) return 'transparent';
  const t = Math.max(0, Math.min(1, ink.tint / 100));
  if (layer.kind === 'separation') {
    const v = Math.round(255 * (1 - t));
    return rgbHex(v, v, v);
  }
  const [r, g, b] = inkRgb(layer.ink, 100, '#FFFFFF', env.cat);
  return rgbHex(255 + (r - 255) * t, 255 + (g - 255) * t, 255 + (b - 255) * t);
}

/** Replace {ink, tint} objects inside free-form effects with CSS colours (the Compose effect components take strings). */
export function resolveEffectColours(env: RenderEnv, value: unknown): unknown {
  if (Array.isArray(value)) return value.map((v) => resolveEffectColours(env, v));
  if (value && typeof value === 'object') {
    if (isInk(value)) return colourOf(env, value);
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, resolveEffectColours(env, v)]),
    );
  }
  if (typeof value === 'string' && env.layer && /^#[0-9a-f]{3,8}$/i.test(value))
    return colourOf(env, value);
  return value;
}
