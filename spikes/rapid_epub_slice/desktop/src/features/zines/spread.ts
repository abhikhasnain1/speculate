// Which pages are on screen together. The cover is alone, then pages pair up (2-3, 4-5, ...) like a book opened flat;
// an odd last page is alone. Each page keeps its slot of the open book (left or right of the spine) even when alone.

export function spreadFor(index: number, count: number): number[] {
  if (index === 0 || count <= 1) return [0];
  const left = index % 2 === 1 ? index : index - 1;
  return left + 1 < count ? [left, left + 1] : [left];
}

/** True when the two page indexes are shown in the same spread. */
export function sameSpread(a: number, b: number, count: number): boolean {
  return spreadFor(a, count).join() === spreadFor(b, count).join();
}

export type Slot = 'left' | 'right';
/** The side of the spine a page sits on: the cover (index 0) and every even-numbered page after it are on the right. */
export function slotOf(index: number): Slot {
  return index % 2 === 0 ? 'right' : 'left';
}
