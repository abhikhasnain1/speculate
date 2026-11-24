import type { JSONContent } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { splitLines } from '../lib/docmap';
import { attrsForMarks, marksForAttrs, normaliseSpans, piecesOf } from '../lib/runs';
import type { Span } from '../lib/runs';

/** The editor document for one page: a paragraph per line, text nodes split at every format-run boundary. */
export function buildDocJson(
  pageText: string,
  base: number,
  spans: readonly Span[],
  blockSize: number,
  align: string,
): JSONContent {
  const { lines, breaks } = splitLines(pageText);
  const content: JSONContent[] = [];
  let cs = base;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    const attrs = { textAlign: align };
    if (line.length === 0) content.push({ type: 'paragraph', attrs });
    else {
      content.push({
        type: 'paragraph',
        attrs,
        content: piecesOf(line, cs, spans).map((p) => {
          const marks = marksForAttrs(p.attrs, blockSize);
          return marks.length
            ? { type: 'text', text: p.text, marks }
            : { type: 'text', text: p.text };
        }),
      });
    }
    cs += line.length + ((breaks[i] as number | undefined) ?? 0);
  }
  return { type: 'doc', content };
}

/** The document's text with paragraphs joined by "\n". */
export function serialise(doc: PMNode): string {
  return doc.textBetween(0, doc.content.size, '\n', '\n');
}

/** Format spans read back out of the document, in absolute engine offsets. */
export function docToSpans(
  doc: PMNode,
  breakLens: readonly number[],
  base: number,
  blockSize: number,
): Span[] {
  const spans: Span[] = [];
  let cs = base;
  let i = 0;
  doc.forEach((para) => {
    para.forEach((node, offset) => {
      if (!node.isText) return;
      const attrs = attrsForMarks(
        node.marks as unknown as { type: { name: string }; attrs: Record<string, unknown> }[],
        blockSize,
      );
      const start = cs + offset;
      spans.push({ start, end: start + (node.text?.length ?? 0), attrs });
    });
    cs += para.content.size + ((breakLens[i] as number | undefined) ?? 1);
    i += 1;
  });
  return normaliseSpans(spans);
}

/** First paragraph's alignment: the block alignment the engine stores. */
export function docAlign(doc: PMNode): string {
  const first = doc.firstChild;
  const a = first?.attrs.textAlign;
  return typeof a === 'string' && a ? a : 'left';
}

/** Line height and letter spacing are block-level in the engine; the format bar sets them as marks. Find them. */
export function docBlockMarks(doc: PMNode): { leading?: number; tracking?: number } {
  const out: { leading?: number; tracking?: number } = {};
  doc.descendants((node) => {
    if (!node.isText) return;
    for (const m of node.marks) {
      if (m.type.name !== 'textStyle') continue;
      const lh = Number.parseFloat(String(m.attrs.lineHeight ?? ''));
      if (Number.isFinite(lh) && out.leading === undefined) out.leading = lh;
      const ls = String(m.attrs.letterSpacing ?? '');
      if (ls && out.tracking === undefined) out.tracking = Number.parseFloat(ls) || 0;
    }
  });
  return out;
}

/** Remove line height / letter spacing from every textStyle mark (they are now block settings). */
export function stripBlockMarks(editor: import('@tiptap/core').Editor): void {
  const { state } = editor;
  const type = state.schema.marks.textStyle;
  if (!type) return;
  const tr = state.tr;
  let changed = false;
  state.doc.descendants((node, pos) => {
    if (!node.isText) return;
    const m = node.marks.find((x) => x.type === type);
    if (!m || (m.attrs.lineHeight == null && m.attrs.letterSpacing == null)) return;
    changed = true;
    tr.removeMark(pos, pos + node.nodeSize, type);
    const rest = { ...m.attrs, lineHeight: null, letterSpacing: null };
    if (Object.values(rest).some((v) => v != null && v !== ''))
      tr.addMark(pos, pos + node.nodeSize, type.create(rest));
  });
  if (changed) {
    tr.setMeta('composeSync', true);
    editor.view.dispatch(tr);
  }
}

/** Give every paragraph the same alignment (the engine keeps one per text). */
export function setAllAlign(editor: import('@tiptap/core').Editor, align: string): void {
  const { state } = editor;
  const tr = state.tr;
  state.doc.forEach((node, offset) => {
    if (node.attrs.textAlign !== align)
      tr.setNodeMarkup(offset, undefined, { ...node.attrs, textAlign: align });
  });
  if (tr.docChanged) {
    tr.setMeta('composeSync', true);
    editor.view.dispatch(tr);
  }
}
