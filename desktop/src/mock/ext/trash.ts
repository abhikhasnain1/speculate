// Trash additions (S4): permanent delete of one item and Empty trash, as in engine v2 (`DELETE /v2/trash/:kind/:id`,
// `DELETE /v2/trash`). Restore and listing stay in the core mock. A trashed variant whose text is also trashed, and a
// trashed text with trashed variants, block each other like the engine's dependency check: purge the child first.
import type { MockEngine, MockResponse } from '../engine';
import type { ExtContext } from './index';

interface TrashLike {
  kind: string;
  id: string;
  name: string;
}

interface Blocker {
  kind: string;
  id: string;
  name: string;
}

function blockers(engine: MockEngine, kind: string, id: string): Blocker[] {
  const trash = engine.trash as readonly TrashLike[];
  if (kind === 'group') {
    // Like the engine: any variant made from the group keeps it, trashed or not.
    return [...engine.variantStore.values()]
      .filter((v) => v.group_id === id)
      .map((v) => ({
        kind: 'variant',
        id: v.id,
        name: `${v.name} of ${engine.texts.find((t) => t.id === v.text_id)?.title ?? 'a text'}`,
      }));
  }
  if (kind === 'text') {
    const t = engine.texts.find((x) => x.id === id);
    const ids = new Set(t?.variant_ids ?? []);
    return trash
      .filter((x) => x.kind === 'variant' && ids.has(x.id))
      .map((x) => ({ kind: x.kind, id: x.id, name: x.name }));
  }
  return [];
}

export function handle(engine: MockEngine, ctx: ExtContext): MockResponse | null {
  if (ctx.seg[0] !== 'trash' || ctx.method !== 'DELETE') return null;
  const trash = engine.trash as unknown as TrashLike[];
  if (ctx.seg.length === 3) {
    const kind = ctx.seg[1]!;
    const id = ctx.seg[2]!;
    const idx = trash.findIndex((t) => t.kind === kind && t.id === id);
    if (idx === -1) return engine.nf(kind, id);
    const b = blockers(engine, kind, id);
    if (b.length)
      return engine.err(
        'trash_item_in_use',
        'Other items still depend on this one. Remove or permanently delete them first.',
        409,
        { kind, id, blockers: b },
      );
    trash.splice(idx, 1);
    return engine.ok({ kind, id, purged: true });
  }
  if (ctx.seg.length === 1) {
    const purged: { kind: string; id: string; name: string }[] = [];
    const skipped: {
      kind: string;
      id: string;
      name: string;
      reason: string;
      blockers: Blocker[];
    }[] = [];
    // children first, so a text goes only after its variants
    for (const t of [...trash].sort(
      (a, b) => Number(b.kind === 'variant') - Number(a.kind === 'variant'),
    )) {
      const b = blockers(engine, t.kind, t.id);
      if (b.length) {
        skipped.push({ kind: t.kind, id: t.id, name: t.name, reason: 'in_use', blockers: b });
        continue;
      }
      trash.splice(trash.indexOf(t), 1);
      purged.push({ kind: t.kind, id: t.id, name: t.name });
    }
    return engine.ok({ purged, skipped });
  }
  return null;
}
