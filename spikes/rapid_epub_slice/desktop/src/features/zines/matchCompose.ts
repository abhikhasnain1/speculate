// "Match Compose": make a frame show its composition exactly as Compose does now. Pure over `Page[]`, so the studio can
// run it as one undoable commit and tests can run it without a store.
//
// A matched frame has the variant's latest revision, no effects of its own and none of the block look keys that Compose
// also sets. It keeps what belongs to the frame: its size and fit, and a Context frame's part toggles and part styles.
import type { CompositionFrame, ContextFrame, Frame, Page, TextLike } from './model';
import { contextsOf } from './contextLinks';

/** The block keys Compose also sets: the frame's own copy hides Compose's. */
export const COMPOSE_BLOCK_KEYS = ['font', 'leading', 'tracking', 'align', 'color'] as const;

type MatchFrame = CompositionFrame | ContextFrame | (TextLike & { type: 'comp_context' });

export function followsComposition(f: Frame): f is MatchFrame {
  if (f.type === 'composition') return true;
  if (f.type === 'comp_context') return true;
  return f.type === 'context' && !!f.variant_id;
}

/** The engine's default block colour: not a choice, so a frame must never store it as its own. */
export const ENGINE_DEFAULT_COLOUR = '#1c1a17';

/** True when a frame carries effects or block look keys of its own. */
export function hasOwnLook(f: TextLike): boolean {
  const eff = f.effects && typeof f.effects === 'object' ? Object.keys(f.effects).length : 0;
  if (eff > 0) return true;
  const b = f.block as Record<string, unknown>;
  if (b.effects !== undefined) return true;
  return COMPOSE_BLOCK_KEYS.some((k) => b[k] !== undefined && b[k] !== null);
}

/** Does this frame already match Compose? `latest` is the variant's newest revision (null while unknown). */
export function matchesCompose(f: Frame, latest: number | null): boolean {
  if (!followsComposition(f)) return true;
  if (hasOwnLook(f)) return false;
  if ('revision' in f && f.revision !== null && latest !== null && f.revision < latest)
    return false;
  return true;
}

/** The frame without effects or text look of its own: how a composition enters a zine, and what Match Compose leaves. */
export function withoutOwnLook<F extends TextLike>(f: F): F {
  const block: Record<string, unknown> = { ...f.block };
  delete block.effects;
  for (const k of COMPOSE_BLOCK_KEYS) delete block[k];
  return { ...f, block, effects: {} } as F;
}

/**
 * The pages after Match Compose on one frame. `latest` maps a variant id to its newest revision. A composition frame
 * also brings its linked Context frames along (a Context frame that carries a revision moves to the latest too); a
 * Context frame moves the composition it describes to the latest revision.
 */
export function matchComposePages(
  pages: Page[],
  frameId: string,
  latest: ReadonlyMap<string, number>,
): Page[] {
  let target: Frame | undefined;
  for (const p of pages) target ??= p.frames.find((f) => f.id === frameId);
  if (!target || !followsComposition(target)) return pages;
  const touch = new Map<string, (f: Frame) => Frame>();
  const toLatest = (f: Frame): Frame => {
    const v = 'variant_id' in f ? f.variant_id : null;
    const rev = v ? latest.get(v) : undefined;
    return rev !== undefined && 'revision' in f ? ({ ...f, revision: rev } as Frame) : f;
  };
  touch.set(frameId, (f) => withoutOwnLook(toLatest(f) as TextLike) as Frame);
  if (target.type === 'composition') {
    for (const l of contextsOf(pages, target.id)) touch.set(l.frame.id, toLatest);
  } else if (target.type === 'comp_context' && target.composition_id) {
    touch.set(target.composition_id, toLatest);
  }
  return pages.map((p) => {
    if (!p.frames.some((f) => touch.has(f.id))) return p;
    return { ...p, frames: p.frames.map((f) => touch.get(f.id)?.(f) ?? f) };
  });
}
