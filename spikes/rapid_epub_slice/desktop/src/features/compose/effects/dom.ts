// DOM builders for the parts that are not the word itself. Used by the ProseMirror widget decorations; the React
// components render the same structure as elements, so the shared stylesheet covers both.
import type { MarkParts } from './parts';

function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const e = doc.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Widget placed before the word: the struck ghost or the margin tick. Zero width, so it never moves the text. */
export function buildBefore(
  parts: MarkParts,
  vars: Record<string, string>,
  doc: Document = document,
): HTMLElement | null {
  if (parts.ghost !== undefined) {
    const anchor = el(doc, 'span', 'fx-ghost-anchor');
    anchor.setAttribute('aria-hidden', 'true');
    anchor.appendChild(el(doc, 'span', 'fx-ghost', parts.ghost));
    for (const [k, val] of Object.entries(vars)) anchor.style.setProperty(k, val);
    return anchor;
  }
  if (parts.tick) {
    const anchor = el(doc, 'span', 'fx-anchor');
    anchor.setAttribute('aria-hidden', 'true');
    anchor.appendChild(el(doc, 'span', 'fx-tick'));
    for (const [k, val] of Object.entries(vars)) anchor.style.setProperty(k, val);
    return anchor;
  }
  return null;
}

/** Widget placed after the word: the citation number, plus its margin twin. */
export function buildAfter(
  parts: MarkParts,
  vars: Record<string, string>,
  doc: Document = document,
): HTMLElement | null {
  if (!parts.cite) return null;
  const wrap = el(doc, 'span', 'fx-after');
  wrap.setAttribute('aria-hidden', 'true');
  wrap.appendChild(el(doc, parts.cite.sub ? 'sub' : 'sup', 'fx-cite', parts.cite.text));
  if (parts.margin) {
    const anchor = el(doc, 'span', 'fx-anchor');
    anchor.appendChild(el(doc, 'span', 'fx-margin', parts.margin));
    wrap.appendChild(anchor);
  }
  for (const [k, val] of Object.entries(vars)) wrap.style.setProperty(k, val);
  return wrap;
}
