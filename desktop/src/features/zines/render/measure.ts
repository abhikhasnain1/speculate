// Where the text of a frame sits on screen, for lining one frame's rows up with another's sentences. DOM only.

function visibleTextNodes(root: HTMLElement): Text[] {
  const out: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    // widgets (struck ghost words, citation numbers, margin ticks) are marked aria-hidden and are not part of the text
    acceptNode: (n) =>
      n.parentElement?.closest('[aria-hidden="true"]') && root.contains(n.parentElement)
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n as Text);
  return out;
}

/**
 * The top (client px) of the line the character at `offset` of `root`'s text is on, or null when it cannot be found.
 * The offset counts the text the reader sees, not the citation numbers drawn between the words.
 */
export function textOffsetTop(root: HTMLElement, offset: number): number | null {
  return textOffsetBand(root, offset)?.top ?? null;
}

/**
 * Which drawn line holds the character at `offset` of the text, and how many characters into it. `paras` are the lines as
 * a composition frame draws them (one block per line, its first character's offset in the text and its length): the
 * line breaks are not drawn, so a count of the drawn characters runs one short per line. An offset in a gap (a break) is
 * the start of the next line; one before the first line or past the last one is not drawn here: null.
 */
export function locateInLines(
  paras: readonly { at: number; len: number }[],
  offset: number,
): { line: number; k: number } | null {
  for (let i = 0; i < paras.length; i++) {
    const p = paras[i]!;
    if (offset >= p.at + p.len) continue;
    if (offset >= p.at) return { line: i, k: offset - p.at };
    return i === 0 ? null : { line: i, k: 0 };
  }
  return null;
}

/** The top and bottom (client px) of the first line box of the character `k` into the visible text of `root`, or null. */
function charBand(root: HTMLElement, k: number): { top: number; bottom: number } | null {
  const nodes = visibleTextNodes(root).filter((n) => n.data.length > 0);
  let seen = 0;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!;
    const len = node.data.length;
    // past the last character (the text drawn is shorter than the text asked for): its last character
    if (k < seen + len || i === nodes.length - 1) {
      const at = Math.min(len - 1, Math.max(0, k - seen));
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      const rect =
        [...range.getClientRects()].find((r) => r.height > 0) ?? range.getBoundingClientRect();
      return rect.height > 0 ? { top: rect.top, bottom: rect.bottom } : null;
    }
    seen += len;
  }
  return null;
}

/**
 * The top and bottom (client px) of the line the character at `offset` is on, or null when it is not drawn in `root`.
 * The offset counts the text the reader sees, not the citation numbers drawn between the words. In text drawn line by
 * line (`<MarkedText paragraphs>`: each line has `data-at` and `data-len`) it is the offset in the engine's text, line
 * breaks included; in any other text it counts the drawn characters from the start of `root`.
 */
export function textOffsetBand(
  root: HTMLElement,
  offset: number,
): { top: number; bottom: number } | null {
  const lines = Array.from(root.querySelectorAll<HTMLElement>('.fx-para[data-at]'));
  if (lines.length) {
    const hit = locateInLines(
      lines.map((l) => ({ at: Number(l.dataset.at), len: Number(l.dataset.len) })),
      offset,
    );
    if (!hit) return null;
    const line = lines[hit.line]!;
    return charBand(line, hit.k) ?? rectBand(line);
  }
  return charBand(root, offset);
}

function rectBand(el: HTMLElement): { top: number; bottom: number } | null {
  const r = el.getBoundingClientRect();
  return r.height > 0 ? { top: r.top, bottom: r.bottom } : null;
}

/**
 * True when the element is drawn upside down (a panel of an imposed sheet that is turned 180 degrees). Its visual top is
 * then its layout bottom, so a measurement taken from the visual top would move whenever the element grows.
 */
export function drawnUpsideDown(el: Element): boolean {
  let sign = 1;
  for (let n: Element | null = el; n; n = n.parentElement) {
    const t = getComputedStyle(n).transform;
    if (!t || t === 'none') continue;
    if (typeof DOMMatrixReadOnly === 'undefined') return false;
    const m = new DOMMatrixReadOnly(t);
    if (m.d < 0) sign = -sign;
  }
  return sign < 0;
}

/** Where a page stands on screen: its client top and height, its layout height (unscaled) and whether it is drawn turned 180 degrees. */
export interface PageGeom {
  top: number;
  height: number;
  layoutHeight: number;
  flipped: boolean;
}

export function pageGeom(page: HTMLElement): PageGeom {
  return {
    top: page.getBoundingClientRect().top,
    height: page.getBoundingClientRect().height,
    layoutHeight: page.offsetHeight,
    flipped: drawnUpsideDown(page),
  };
}

/**
 * A vertical span (client px) seen in a page, as layout px measured down from that page's own top edge. It does not matter
 * where the page stands on screen, how far it is zoomed, or whether it is turned over: two spans read this way from two
 * different pages (the poem on one, the rows' box on another) can be compared, which is what lines the rows up.
 */
export function spanInPage(
  span: { top: number; bottom: number },
  page: PageGeom,
): { top: number; bottom: number } {
  const k = page.layoutHeight > 0 ? page.height / page.layoutHeight : 1;
  const top = (span.top - page.top) / k;
  const bottom = (span.bottom - page.top) / k;
  return page.flipped
    ? { top: page.layoutHeight - bottom, bottom: page.layoutHeight - top }
    : { top, bottom };
}

/** Sent to the rows of a Context frame that stand level with a poem: put them where the current text size asks for. */
export const RELAYOUT_EVENT = 'speculate:relayout-rows';

/**
 * Lets everything inside a text flow that lays itself out from measurements (the level rows of a Context frame) catch
 * up with the flow's font size now, not a frame later. The text fit calls this after each size it tries.
 */
export function relayoutFlow(flow: HTMLElement): void {
  flow.querySelectorAll('.zc-aligned').forEach((el) => el.dispatchEvent(new Event(RELAYOUT_EVENT)));
}
