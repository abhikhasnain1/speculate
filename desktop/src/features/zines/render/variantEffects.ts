// The effects a frame draws with, layered: the variant's own Compose format is the BASE (what the creator set in
// Compose: marks, passages, text settings, block font, leading, tracking, alignment, colour and the format runs); the
// frame's own studio edits sit on top. The studio canvas, the thumbnails and the print route all go through here, so a
// placed composition looks the way it did in Compose until someone changes it on purpose.
//
// Exported for other frame kinds (a Context frame wears its composition's effects): call `resolveVariantEffects` with
// the composition's variant and the layers (the composition's, then the host's), or `useVariantEffects` in a component.
import { useMemo } from 'react';
import { resolveEffects } from '../compose-effects';
import type { EffectsConfig } from '../compose-effects';
import type { Variant } from '../../compose/deps';
import type { EngineRun } from '../../compose/api';
import type { BlockFormat } from '../model';
import { colourOf, resolveEffectColours } from './env';
import { nearestInk } from '../riso';
import type { RenderEnv } from './env';

/** What `format.block.effects` holds: the preset id and the mark, passage and text parameters. */
export type RawEffects = NonNullable<BlockFormat['effects']>;
type Section = 'marks' | 'passages' | 'text';
const SECTIONS: readonly Section[] = ['marks', 'passages', 'text'];

const isObject = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** True when a layer says anything at all. */
export function hasEffects(layer: unknown): boolean {
  if (!isObject(layer)) return false;
  return SECTIONS.some((k) => isObject(layer[k]) && Object.keys(layer[k] as object).length > 0);
}

/** The effects the variant carries from Compose (`format.block.effects`), or nothing. */
export function variantBaseEffects(variant: Pick<Variant, 'format'> | undefined): RawEffects {
  const e = variant?.format?.block?.effects;
  return isObject(e) ? (e as RawEffects) : {};
}

/**
 * Lay effect layers over each other, later ones on top. Each section (marks, passages, text) merges key by key, so a
 * layer that only changes the mark colour leaves the rest of the base alone. A layer that changes anything clears the
 * preset name (the result is no longer that preset) unless the layer names a preset itself.
 */
export function mergeEffects(...layers: unknown[]): RawEffects {
  const out: Record<string, unknown> = {};
  for (const layer of layers) {
    if (!isObject(layer) || !hasEffects(layer)) continue;
    for (const k of SECTIONS) {
      const own = layer[k];
      if (isObject(own) && Object.keys(own).length) out[k] = { ...(out[k] as object), ...own };
    }
    out.preset = 'preset' in layer ? (layer.preset ?? null) : null;
  }
  return out as RawEffects;
}

/**
 * The block size Compose draws this variant at (px). A zine frame draws the same text at its own size, so every effect
 * setting stored in px is drawn in em of this size (see MarkedText emBase): the same proportions at any zine size.
 */
export function composeBlockSize(variant: Pick<Variant, 'format'> | undefined): number {
  const s = variant?.format?.block?.size;
  return typeof s === 'number' && s > 0 ? s : 18;
}

/** The variant's format runs (bold, italic, size steps and so on), as Compose draws them. */
export function variantRuns(variant: Pick<Variant, 'format'> | undefined): EngineRun[] {
  const r = variant?.format?.runs;
  return Array.isArray(r) ? (r as unknown as EngineRun[]) : [];
}

/** The engine's default block colour: a variant that never chose one carries it, and the zine's own ink must win then. */
const ENGINE_DEFAULT_COLOUR = '#1c1a17';

/**
 * The block settings a frame draws with: the variant's font, size, leading, tracking, alignment and colour, then the
 * frame's own on top. The engine's default colour is not "chosen", so a zine ink (Riso) keeps its text colour.
 */
export function resolveVariantBlock(
  variant: Pick<Variant, 'format'> | undefined,
  own: BlockFormat | undefined,
): BlockFormat {
  const base = (variant?.format?.block ?? {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of ['font', 'size', 'leading', 'tracking', 'align'] as const)
    if (base[k] !== undefined && base[k] !== null) out[k] = base[k];
  const c = base.color;
  if (typeof c === 'string' && c.toLowerCase() !== ENGINE_DEFAULT_COLOUR) out.color = c;
  else if (isObject(c)) out.color = c;
  for (const [k, v] of Object.entries(own ?? {}))
    if (k !== 'effects' && v !== undefined && v !== null) out[k] = v;
  return out as BlockFormat;
}

type Theme = { mark_theme?: string; passage_theme?: string };

/**
 * The full effects of a frame: the variant's effects as the base, then each layer on top (a composition's block
 * effects and frame effects, then the host's), the zine's Riso inks resolved to colours, and the variant's mark and
 * passage themes for whatever nothing set.
 */
export function resolveVariantEffects(
  env: RenderEnv,
  variant: (Pick<Variant, 'format'> & Theme) | undefined,
  layers: unknown[],
  passageFallback = 'hover_all',
): EffectsConfig {
  // Ink colours become plain CSS colours here, off the plate; onPlate then moves each colour to its plate exactly once
  // (resolving on the plate first would turn a pink mark into black, which the plate pass would then call blue).
  const merged = resolveEffectColours(
    { ...env, layer: null },
    mergeEffects(variantBaseEffects(variant), ...layers),
  );
  return onPlate(env, resolveVariantConfig(variant, [merged], passageFallback, false));
}

/** A colour with no ink in it: what an effect is drawn in on a plate that does not carry its ink. */
const NO_INK = '#ffffff00';

/**
 * The effects in a Riso zine's inks. The effects name their own colours (Compose's, and the themes fill in a default
 * pink and blue nobody chose), so each colour goes to the nearest of the zine's inks.
 *
 * Drawn whole (the reader PDF, the booklet), a colour becomes that ink at its tint, so the page prints in the zine's
 * inks and not in Compose's orange. Drawn plate by plate, a plate that is not that ink gets a colour with no ink in
 * it, and no grain or shadow either (both are dark speckle that would print as a light screen on every plate). The
 * effect stays (the words keep their room, so the plates register); only its paint moves to the plate that owns it.
 * Outside a Riso zine nothing changes.
 */
export function onPlate(env: RenderEnv, cfg: EffectsConfig): EffectsConfig {
  if (!env.riso.enabled || !env.riso.inks.length) return cfg;
  const paint = (c: string) => {
    if (!/^#[0-9a-f]{6}$/i.test(c)) return c;
    if (!env.layer) {
      return colourOf(env, nearestInk(c, env.riso.inks, env.riso.paper, env.cat));
    }
    const out = colourOf(env, c);
    return out === 'transparent' ? NO_INK : out;
  };
  const section = <T extends { color: string; grain: number; shadow: number }>(e: T): T => {
    const color = paint(e.color);
    return color === NO_INK ? { ...e, color, grain: 0, shadow: 0 } : { ...e, color };
  };
  return { ...cfg, marks: section(cfg.marks), passages: section(cfg.passages) };
}

/**
 * The same layering with colours left as they are (CSS colours, which is what the effects editor speaks). The studio
 * flattens Riso inks to CSS colours itself before calling this.
 */
export function resolveVariantConfig(
  variant: (Pick<Variant, 'format'> & Theme) | undefined,
  layers: unknown[],
  passageFallback = 'hover_all',
  withBase = true,
): EffectsConfig {
  const merged = withBase
    ? mergeEffects(variantBaseEffects(variant), ...layers)
    : mergeEffects(...layers);
  return resolveEffects(
    merged as Parameters<typeof resolveEffects>[0],
    (variant?.mark_theme as never) ?? 'underline',
    (variant?.passage_theme as never) ?? (passageFallback as never),
  );
}

/** Where a frame's effects come from, for the Effects button: Compose's, the frame's own, or both (edited on top). */
export function effectsOrigin(
  variant: Pick<Variant, 'format'> | undefined,
  layers: unknown[],
): 'compose' | 'custom' | 'default' {
  if (layers.some(hasEffects)) return 'custom';
  return hasEffects(variantBaseEffects(variant)) ? 'compose' : 'default';
}

/** Hook form: the resolved effects, the block and the runs of a frame wearing a variant, memoised. */
export function useVariantEffects(
  env: RenderEnv,
  variant: (Pick<Variant, 'format'> & Theme) | undefined,
  ownBlock: BlockFormat | undefined,
  ownEffects: unknown,
  passageFallback = 'hover_all',
): { effects: EffectsConfig; block: BlockFormat; runs: EngineRun[] } {
  return useMemo(
    () => ({
      effects: resolveVariantEffects(
        env,
        variant,
        [ownBlock?.effects, ownEffects],
        passageFallback,
      ),
      block: resolveVariantBlock(variant, ownBlock),
      runs: variantRuns(variant),
    }),
    [env, variant, ownBlock, ownEffects, passageFallback],
  );
}
