// The link between a Context frame and the composition frame it tells about: finding both ends, keeping the link honest
// when frames are deleted, copied or moved between pages, and placing a new Context frame beside its composition.
// Pure over `Page[]`, so every edit that goes through the document can run `repairLinks` and nothing dangles.
import type { Box, CompContextFrame, CompositionFrame, Frame, Page } from './model';
import { legalBox, newCompContextFrame } from './model';

export interface Located<F extends Frame> {
  frame: F;
  pageIndex: number;
}

export function findComposition(
  pages: readonly Page[],
  id: string | null | undefined,
): Located<CompositionFrame> | null {
  if (!id) return null;
  for (let pageIndex = 0; pageIndex < pages.length; pageIndex += 1) {
    const f = pages[pageIndex]!.frames.find((x) => x.id === id);
    if (f && f.type === 'composition') return { frame: f, pageIndex };
  }
  return null;
}

/** The Context frames that describe this composition frame, on any page. */
export function contextsOf(
  pages: readonly Page[],
  compositionId: string,
): Located<CompContextFrame>[] {
  const out: Located<CompContextFrame>[] = [];
  pages.forEach((p, pageIndex) => {
    for (const f of p.frames)
      if (f.type === 'comp_context' && f.composition_id === compositionId)
        out.push({ frame: f, pageIndex });
  });
  return out;
}

/** The two ends of a link, from either frame: what a selection should light up. */
export function linkedWith(pages: readonly Page[], frame: Frame): Frame[] {
  if (frame.type === 'composition') return contextsOf(pages, frame.id).map((l) => l.frame);
  if (frame.type === 'comp_context') {
    const c = findComposition(pages, frame.composition_id);
    return c ? [c.frame] : [];
  }
  return [];
}

/** A Context frame whose composition frame is gone (deleted, or not a composition any more) is unlinked, not left dangling. */
export function repairLinks(pages: Page[]): Page[] {
  const comps = new Set<string>();
  for (const p of pages) for (const f of p.frames) if (f.type === 'composition') comps.add(f.id);
  let changed = false;
  const out = pages.map((p) => {
    if (
      !p.frames.some(
        (f) => f.type === 'comp_context' && f.composition_id && !comps.has(f.composition_id),
      )
    )
      return p;
    changed = true;
    return {
      ...p,
      frames: p.frames.map((f) =>
        f.type === 'comp_context' && f.composition_id && !comps.has(f.composition_id)
          ? { ...f, composition_id: null }
          : f,
      ),
    };
  });
  return changed ? out : pages;
}

/**
 * Copies get new ids. A copied Context frame follows its composition when that was copied with it (so a duplicated page
 * keeps each pair together); a lone copy keeps pointing at the original, which is still there.
 */
export function relinkCopies<F extends Frame>(
  copies: readonly F[],
  idMap: ReadonlyMap<string, string>,
): F[] {
  return copies.map((f) =>
    f.type === 'comp_context' && f.composition_id && idMap.has(f.composition_id)
      ? ({ ...f, composition_id: idMap.get(f.composition_id)! } as F)
      : f,
  );
}

/**
 * Where a new Context frame goes: in the free space beside its composition (right, else left), the same height and top,
 * so the sentence rows have something to line up with. Falls back to below, then over the right edge.
 */
export function contextBoxBeside(comp: Box, pageMm: { w: number; h: number }): Box {
  const w = Math.min(0.42, Math.max(0.2, comp.w * 0.7));
  const gap = 0.02;
  const right = comp.x + comp.w + gap;
  if (right + w <= 1.05) return legalBox({ x: right, y: comp.y, w, h: comp.h });
  const left = comp.x - gap - w;
  if (left >= -0.05) return legalBox({ x: left, y: comp.y, w, h: comp.h });
  const h = Math.min(0.3, Math.max(0.12, (1 - comp.y - comp.h) * 0.9));
  void pageMm;
  return legalBox({ x: comp.x, y: Math.min(comp.y + comp.h + gap, 1 - h), w: comp.w, h });
}

export function newContextFor(
  comp: CompositionFrame,
  pageMm: { w: number; h: number },
): CompContextFrame {
  return newCompContextFrame(contextBoxBeside(comp.box, pageMm), comp.id);
}
