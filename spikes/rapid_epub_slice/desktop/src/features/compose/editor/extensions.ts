import { Extension } from '@tiptap/core';
import type { AnyExtension } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Highlight from '@tiptap/extension-highlight';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import { createFormatExtensions } from '../../../ui';
import { highlightStyle } from '../effects/ink';
import { markParts } from '../effects/parts';
import type { MarkParts } from '../effects/parts';
import { buildAfter, buildBefore } from '../effects/dom';
import type { MarkEffect, MarkLike, RenderContext } from '../effects/types';
import { DocMap } from '../lib/docmap';

/**
 * The shared format extensions with three Compose adjustments:
 *  - the document is plain text in paragraphs (the engine stores text + runs), so headings, lists, quotes and hard
 *    breaks are off;
 *  - undo and redo are the engine's, so the editor's own history is off;
 *  - a highlight switches the text to a contrasting ink (the highlight extension keeps inheriting the ink).
 */
export const HighlightInk = Highlight.extend({
  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (el: HTMLElement) =>
          el.getAttribute('data-color') || el.style.backgroundColor || null,
        renderHTML: (attrs: Record<string, unknown>) => {
          const colour = typeof attrs.color === 'string' ? attrs.color : '';
          if (!colour) return {};
          const h = highlightStyle(colour);
          return {
            'data-color': colour,
            style: `background-color: ${h.backgroundColor}; color: ${h.color}`,
          };
        },
      },
    };
  },
});

export interface ComposeKeyOptions {
  onUndo: () => void;
  onRedo: () => void;
}

/**
 * Ctrl+Z is the engine's undo and Ctrl+Shift+Z / Ctrl+Y its redo (the engine keeps the one history, so ProseMirror's
 * own is never used). Cut, copy, paste and select all are left to the browser.
 */
export const ComposeKeys = Extension.create<ComposeKeyOptions>({
  name: 'composeKeys',
  priority: 1000,
  addOptions() {
    return { onUndo: () => undefined, onRedo: () => undefined };
  },
  addKeyboardShortcuts() {
    return {
      'Mod-z': () => {
        this.options.onUndo();
        return true;
      },
      'Mod-y': () => {
        this.options.onRedo();
        return true;
      },
      'Mod-Shift-z': () => {
        this.options.onRedo();
        return true;
      },
    };
  },
});

export interface MarksMeta {
  marks: readonly MarkLike[];
  effect: MarkEffect;
  context: RenderContext;
  /** Length of the line break after each paragraph of the current page text (engine offsets stay exact). */
  breakLens: readonly number[];
  /** Engine offset of the first character in the document. */
  base: number;
  /** The current word (the one last clicked or reached with the keyboard). */
  focus: { start: number; end: number } | null;
  /** Words waiting for the engine. */
  pending: readonly { start: number; end: number }[];
  /** The word under the pointer. */
  hover: { start: number; end: number } | null;
}

export const marksKey = new PluginKey<DecorationSet>('composeMarks');

export function mapForDoc(doc: PMNode, breakLens: readonly number[], base: number): DocMap {
  const lengths: number[] = [];
  doc.forEach((child) => lengths.push(child.content.size));
  return DocMap.fromLengths(lengths, breakLens, base);
}

/**
 * Everything a widget's DOM is built from. ProseMirror keeps a widget's DOM while its key is unchanged, so the key must
 * change whenever any of these does (a colour, a thickness, the ghost text, the number), or the old drawing stays.
 */
export function widgetSignature(parts: MarkParts, effectStyle: string): string {
  const raw = JSON.stringify([
    effectStyle,
    parts.ghost ?? null,
    parts.tick ? 1 : 0,
    parts.cite ? [parts.cite.text, parts.cite.sub ? 1 : 0] : null,
    parts.margin ?? null,
    Object.entries(parts.vars).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  ]);
  let h = 5381;
  for (let i = 0; i < raw.length; i++) h = ((h * 33) ^ raw.charCodeAt(i)) >>> 0;
  return `${h.toString(36)}.${raw.length}`;
}

function styleString(vars: Record<string, string>): string {
  return Object.entries(vars)
    .map(([k, v]) => `${k}:${v}`)
    .join(';');
}

export function buildDecorations(doc: PMNode, meta: MarksMeta): DecorationSet {
  const map = mapForDoc(doc, meta.breakLens, meta.base);
  const end = map.paras.length ? (map.paras[map.paras.length - 1]?.ce ?? 0) : 0;
  const decos: Decoration[] = [];
  for (const m of meta.marks) {
    if (m.start < meta.base || m.end > end || m.end <= m.start) continue;
    const from = map.charToPos(m.start);
    const to = map.charToPos(m.end);
    if (to <= from) continue;
    const parts = markParts(m, meta.effect, meta.context);
    decos.push(
      Decoration.inline(from, to, {
        class: parts.className,
        style: styleString(parts.vars),
        ...parts.data,
      }),
    );
    const key = `${m.index}:${m.start}`;
    const sig = widgetSignature(parts, meta.effect.style);
    if (parts.ghost !== undefined || parts.tick) {
      decos.push(
        Decoration.widget(
          from,
          () => buildBefore(parts, parts.vars) ?? document.createElement('span'),
          {
            side: -1,
            key: `b${key}:${sig}`,
            ignoreSelection: true,
          },
        ),
      );
    }
    if (parts.cite) {
      decos.push(
        Decoration.widget(
          to,
          () => buildAfter(parts, parts.vars) ?? document.createElement('span'),
          {
            side: 1,
            key: `a${key}:${sig}`,
            ignoreSelection: true,
          },
        ),
      );
    }
  }
  const word = (w: { start: number; end: number }, cls: string) => {
    if (w.start < meta.base || w.end > end || w.end <= w.start) return;
    decos.push(Decoration.inline(map.charToPos(w.start), map.charToPos(w.end), { class: cls }));
  };
  // One treatment per word: a changed word is drawn by its effect and nothing else is stacked on it, and a hovered plain
  // word is a quiet underline. The current word has no box and no ring: it shows its effect and nothing more. The one
  // class it carries marks it for the keyboard indicator (a small pointer under it, only while the sheet has keyboard
  // focus), which is not a box.
  const onMark = (w: { start: number; end: number }) =>
    meta.marks.some((m) => m.start < w.end && m.end > w.start);
  if (meta.focus) word(meta.focus, 'cmp-word cmp-word--focus');
  if (meta.hover && !onMark(meta.hover)) word(meta.hover, 'cmp-word cmp-word--hover');
  for (const p of meta.pending) word(p, 'cmp-word cmp-word--pending');
  return DecorationSet.create(doc, decos);
}

/** ProseMirror plugin holding the change-mark decorations. They are never part of the document. */
export const ChangeMarks = Extension.create({
  name: 'composeChangeMarks',
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: marksKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, old) {
            const meta = tr.getMeta(marksKey) as MarksMeta | undefined;
            if (meta) return buildDecorations(tr.doc, meta);
            return tr.docChanged ? old.map(tr.mapping, tr.doc) : old;
          },
        },
        props: {
          decorations(state) {
            return marksKey.getState(state);
          },
        },
      }),
    ];
  },
});

/**
 * Marks every blank paragraph (empty, or only whitespace) with class cmp-para--blank, so the sheet gives it exactly one
 * line and no paragraph spacing of its own (compose.css), as the zine frames do. A node decoration: the document, the
 * character offsets and the caret are untouched. Computed from the document on every state, so typing into a blank line
 * (or clearing one) updates it at once.
 */
export const BlankParagraphs = Extension.create({
  name: 'composeBlankParagraphs',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('composeBlankParagraphs'),
        props: {
          decorations(state) {
            const decos: Decoration[] = [];
            state.doc.forEach((node, offset) => {
              if (node.type.name === 'paragraph' && node.textContent.trim() === '')
                decos.push(
                  Decoration.node(offset, offset + node.nodeSize, { class: 'cmp-para--blank' }),
                );
            });
            return decos.length ? DecorationSet.create(state.doc, decos) : DecorationSet.empty;
          },
        },
      }),
    ];
  },
});

export function composeExtensions(onUndo: () => void, onRedo: () => void): AnyExtension[] {
  const base = createFormatExtensions() as AnyExtension[];
  const kept = base.filter((e) => e.name !== 'starterKit' && e.name !== 'highlight');
  return [
    StarterKit.configure({
      heading: false,
      blockquote: false,
      bulletList: false,
      orderedList: false,
      listItem: false,
      listKeymap: false,
      hardBreak: false,
      code: false,
      codeBlock: false,
      horizontalRule: false,
      link: false,
      trailingNode: false,
      undoRedo: false,
    }),
    ...kept,
    HighlightInk.configure({ multicolor: true }),
    ComposeKeys.configure({ onUndo, onRedo }),
    ChangeMarks,
    BlankParagraphs,
  ];
}
