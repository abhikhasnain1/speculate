import type { Database } from '../../api/types';

/** The order of the "Pinned first, manual" sort: pinned databases above the rest, each group by sort_order. */
export function ordered<T extends Pick<Database, 'id' | 'pinned' | 'sort_order'>>(
  list: readonly T[],
): T[] {
  return [...list].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return a.sort_order - b.sort_order;
  });
}

export interface OrderChange {
  id: string;
  sort_order: number;
  pinned?: boolean;
}

/** Renumber a final order and report only the databases whose sort_order (or pinned flag) changed. */
function diff<T extends Pick<Database, 'id' | 'pinned' | 'sort_order'>>(
  order: readonly T[],
  pinChange?: { id: string; pinned: boolean },
): OrderChange[] {
  const out: OrderChange[] = [];
  order.forEach((d, i) => {
    const pinnedNow = pinChange && pinChange.id === d.id ? pinChange.pinned : undefined;
    if (d.sort_order !== i || pinnedNow !== undefined)
      out.push({
        id: d.id,
        sort_order: i,
        ...(pinnedNow !== undefined ? { pinned: pinnedNow } : {}),
      });
  });
  return out;
}

/** Drag `dragId` before or after `targetId`. Pinned and unpinned databases do not mix: returns null in that case. */
export function moveTo<T extends Pick<Database, 'id' | 'pinned' | 'sort_order'>>(
  list: readonly T[],
  dragId: string,
  targetId: string,
  after: boolean,
): OrderChange[] | null {
  const order = ordered(list);
  const from = order.findIndex((d) => d.id === dragId);
  const to = order.findIndex((d) => d.id === targetId);
  if (from < 0 || to < 0 || dragId === targetId) return null;
  if (order[from]!.pinned !== order[to]!.pinned) return null;
  const [item] = order.splice(from, 1);
  const at = order.findIndex((d) => d.id === targetId);
  order.splice(at + (after ? 1 : 0), 0, item!);
  return diff(order);
}

/** Move one step up (-1) or down (+1) within its group. */
export function step<T extends Pick<Database, 'id' | 'pinned' | 'sort_order'>>(
  list: readonly T[],
  id: string,
  delta: -1 | 1,
): OrderChange[] | null {
  const order = ordered(list);
  const i = order.findIndex((d) => d.id === id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= order.length) return null;
  if (order[i]!.pinned !== order[j]!.pinned) return null;
  const [item] = order.splice(i, 1);
  order.splice(j, 0, item!);
  return diff(order);
}

/** A newly pinned database goes to the top; unpinning puts it at the top of the unpinned group. */
export function setPinned<T extends Pick<Database, 'id' | 'pinned' | 'sort_order'>>(
  list: readonly T[],
  id: string,
  pinned: boolean,
): OrderChange[] {
  const order = ordered(list);
  const i = order.findIndex((d) => d.id === id);
  if (i < 0) return [];
  const [item] = order.splice(i, 1);
  const pinnedCount = order.filter((d) => d.pinned).length;
  order.splice(pinned ? 0 : pinnedCount, 0, item!);
  return diff(order, { id, pinned });
}
