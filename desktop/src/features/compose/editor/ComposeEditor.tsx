import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import type { CSSProperties } from 'react';
import type { Editor } from '@tiptap/core';
import { RichTextEditor, formatEditorProps, isKeyboardContextMenu, useEditor } from '../../../ui';
import type { EngineBlock, EngineRun } from '../api';
import type { Mark, Token } from '../deps';
import { DocMap, splitLines } from '../lib/docmap';
import { tokenIndexAt } from '../lib/tokens';
import { classifyGesture } from '../lib/gesture';
import type { Point } from '../lib/gesture';
import { diffAgainstEngine, diffText, normaliseBreaks } from '../lib/textdiff';
import { blockStyle, diffRuns, normaliseSpans, spansOfRuns } from '../lib/runs';
import type { MarkEffect, RenderContext } from '../effects/types';
import {
  buildDocJson,
  docAlign,
  docBlockMarks,
  docToSpans,
  serialise,
  setAllAlign,
  stripBlockMarks,
} from './doc';
import { composeExtensions, mapForDoc, marksKey } from './extensions';
import type { MarksMeta } from './extensions';

export interface WordHit {
  index: number;
  token: Token;
}

/** The sheet's selection: where it is on screen, and which characters of the text it covers (engine offsets). */
export interface SelectionInfo {
  empty: boolean;
  rect: DOMRect | null;
  range: { start: number; end: number } | null;
}

export interface ComposeEditorHandle {
  editor: Editor | null;
  /** Commit any pending typing and formatting to the engine now. Resolves when the engine has answered. */
  flush: () => Promise<void>;
  /** Viewport rectangle of a character range (null when not laid out). */
  rectForChars: (start: number, end: number) => DOMRect | null;
  /** The caret as an engine character offset. */
  caretChar: () => number | null;
  /** Viewport rectangle of the current selection (null when it is empty or not laid out). */
  selectionRect: () => DOMRect | null;
  /** The word under a viewport point (null on empty space, punctuation, or outside the sheet text). */
  wordAt: (x: number, y: number) => WordHit | null;
  focus: () => void;
}

export interface ComposeEditorProps {
  /** Changes when a different variant, text or page is shown (the document is rebuilt). */
  docKey: string;
  pageBase: number;
  pageText: string;
  runs: readonly EngineRun[];
  block: EngineBlock;
  marks: readonly Mark[];
  effect: MarkEffect;
  context: RenderContext;
  tokens: readonly Token[];
  mode: 'swap' | 'edit';
  focusStart: number | null;
  hoverRange: { start: number; end: number } | null;
  pending: readonly { start: number; end: number }[];
  label: string;
  className?: string;
  onCycle: (hit: WordHit, direction: 1 | -1) => void;
  onFocusStart: (start: number | null) => void;
  onHoverWord: (hit: WordHit | null) => void;
  onContextWord: (hit: WordHit | null) => void;
  /** Right-click (or the Menu key) on a dragged-over stretch of words in swap mode: the phrase menu, not the word's. */
  onContextPhrase?: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onEditText: (edit: {
    char_start: number;
    char_end: number;
    replacement: string;
  }) => Promise<boolean>;
  onFormat: (payload: {
    block?: Record<string, unknown>;
    runs_set?: Record<string, unknown>[];
  }) => Promise<boolean>;
  onSelection: (info: SelectionInfo) => void;
  onEditorReady: (editor: Editor | null) => void;
  /** A printable key was pressed in swap mode, where the sheet is read-only. */
  onTypeHint?: () => void;
}

const TEXT_DEBOUNCE_MS = 700;
const FORMAT_DEBOUNCE_MS = 120;
/** After the engine answers, the parent needs a moment to render the new engine text into the props. */
const ENGINE_SETTLE_MS = 60;

/**
 * The sheet: a TipTap/ProseMirror editor whose document is built from the engine's variant (text, format runs).
 * Changed-word marks are decorations, never document content. In swap mode it is read-only and a word is a hit target
 * found from pointer coordinates (no per-word DOM nodes: a 30,000-word text stays cheap).
 */
export const ComposeEditor = forwardRef<ComposeEditorHandle, ComposeEditorProps>(
  function ComposeEditor(props, ref) {
    const live = useRef(props);
    live.current = props;
    const flushRef = useRef<() => Promise<void>>(() => Promise.resolve());
    const syncRef = useRef<() => void>(() => undefined);
    const wordAtRef = useRef<(x: number, y: number, target: EventTarget | null) => WordHit | null>(
      () => null,
    );

    const state = useRef({
      docKey: '',
      /** The block alignment last taken from the engine: a change from outside the sheet is applied to the document. */
      align: props.block.align ?? 'left',
      text: '',
      runsKey: '',
      base: 0,
      breaks: [1] as number[],
      timer: 0 as number | ReturnType<typeof setTimeout>,
      /** Settles when the running flush has answered everything, including passes queued behind it. */
      running: null as Promise<void> | null,
      again: false,
      /** The editor text of the edit last sent: the engine text that answers it is not a foreign change. */
      sent: null as string | null,
      mapCache: null as null | { doc: unknown; map: DocMap },
      lastHover: -1,
      /** A mouse button is down on the sheet: a click or a drag-selection is under way. */
      pressed: false,
      /** Where it went down: a click that wobbles a few pixels is still a click (see lib/gesture.ts). */
      downAt: null as Point | null,
      /** Something changed while the button was down: refresh the sheet when it comes up. */
      syncLater: false,
      raf: 0,
    });

    const extensions = useMemo(
      () =>
        composeExtensions(
          () => live.current.onUndo(),
          () => live.current.onRedo(),
        ),
      [],
    );
    const blockSize = typeof props.block.size === 'number' ? props.block.size : 18;

    const initial = useMemo(() => {
      const spans = normaliseSpans(spansOfRuns(props.runs));
      return buildDocJson(
        props.pageText,
        props.pageBase,
        spans,
        blockSize,
        props.block.align ?? 'left',
      );
      // The initial document only; later changes go through the sync effect.
    }, []);

    const editor = useEditor({
      extensions,
      content: initial,
      editable: props.mode === 'edit',
      shouldRerenderOnTransaction: false,
      editorProps: {
        ...formatEditorProps(props.label),
        attributes: {
          ...formatEditorProps(props.label).attributes,
          tabindex: '0',
          spellcheck: 'false',
          class: 'cmp-prose__pm',
        },
        handleDrop: () => true,
        // Every left click on a word cycles it at once, so a double click is two cycles. Repeated clicks never select
        // (in swap mode a double click selects nothing; while editing it keeps the word selection every text editor
        // gives), and a triple-click never grows into a sentence or paragraph. Dragging across text to format it is
        // untouched.
        handleDoubleClick: () => live.current.mode === 'swap',
        handleTripleClick: () => true,
        handleDOMEvents: {
          mousedown: (_view, e) => {
            const me = e as MouseEvent;
            if (me.button !== 0) return false;
            const limit = live.current.mode === 'swap' ? 2 : 3;
            if (me.detail >= limit) {
              me.preventDefault();
              return true;
            }
            return false;
          },
        },
      },
      onTransaction: ({ transaction }) => {
        if (
          transaction.getMeta('composeSync') ||
          transaction.getMeta('preventUpdate') ||
          transaction.getMeta(marksKey)
        )
          return;
        if (!transaction.docChanged) return;
        const formatOnly = transaction.before.content.size === transaction.doc.content.size;
        schedule(formatOnly ? FORMAT_DEBOUNCE_MS : TEXT_DEBOUNCE_MS);
      },
      onSelectionUpdate: ({ editor: ed }) => reportSelection(ed),
      onBlur: () => {
        void flushRef.current();
      },
    });

    const mapperFor = useCallback((ed: Editor): DocMap => {
      const s = state.current;
      const doc = ed.state.doc;
      if (s.mapCache && s.mapCache.doc === doc) return s.mapCache.map;
      const map = mapForDoc(doc, s.breaks, s.base);
      s.mapCache = { doc, map };
      return map;
    }, []);

    const selectionRectOf = useCallback((ed: Editor): DOMRect | null => {
      const { from, to, empty } = ed.state.selection;
      if (empty) return null;
      try {
        const a = ed.view.coordsAtPos(from);
        const b = ed.view.coordsAtPos(to);
        return new DOMRect(
          Math.min(a.left, b.left),
          Math.min(a.top, b.top),
          Math.abs(b.right - a.left) || 1,
          Math.max(a.bottom, b.bottom) - Math.min(a.top, b.top),
        );
      } catch {
        return null;
      }
    }, []);
    const reportSelection = useCallback(
      (ed: Editor) => {
        let range: SelectionInfo['range'] = null;
        if (!ed.state.selection.empty) {
          try {
            const m = mapperFor(ed);
            range = {
              start: m.posToChar(ed.state.selection.from),
              end: m.posToChar(ed.state.selection.to),
            };
          } catch {
            range = null;
          }
        }
        live.current.onSelection({
          empty: ed.state.selection.empty,
          rect: selectionRectOf(ed),
          range,
        });
      },
      [mapperFor, selectionRectOf],
    );

    /** Sends the document's pending text and formatting. Passes run until nothing is left, then the promise settles. */
    async function drain(ed: Editor): Promise<void> {
      const s = state.current;
      // Anything that leaves the document this flush was started for ends the loop: the pass has nothing to apply to.
      const gone = (key: string) => ed.isDestroyed || live.current.docKey !== key;
      try {
        do {
          s.again = false;
          const p = live.current;
          const key = p.docKey;
          const docText = serialise(ed.state.doc);
          const diff = diffAgainstEngine(p.pageText, docText);
          if (diff) {
            s.sent = docText;
            const ok = await p.onEditText({
              char_start: p.pageBase + diff.start,
              char_end: p.pageBase + diff.endA,
              replacement: diff.replacement,
            });
            await new Promise((r) => setTimeout(r, ENGINE_SETTLE_MS));
            if (gone(key)) return;
            const now = serialise(ed.state.doc);
            if (!ok) {
              // The engine refused the edit and stays authoritative.
              rebuildFromEngine();
            } else if (now !== docText) {
              // Typed while the engine was answering: keep it, and diff it against the new engine text next.
              s.again = true;
            } else if (diffAgainstEngine(live.current.pageText, now) !== null) {
              // The engine kept something other than what was sent.
              rebuildFromEngine();
            }
            continue;
          }
          const bs = typeof p.block.size === 'number' ? p.block.size : 18;
          const align = docAlign(ed.state.doc);
          const bm = docBlockMarks(ed.state.doc);
          const blockPatch: Record<string, unknown> = {};
          if (align !== (p.block.align ?? 'left')) blockPatch.align = align;
          if (bm.leading !== undefined && bm.leading !== (p.block.leading ?? 1.5))
            blockPatch.leading = bm.leading;
          if (bm.tracking !== undefined && bm.tracking !== (p.block.tracking ?? 0))
            blockPatch.tracking = bm.tracking;
          const docSpans = docToSpans(ed.state.doc, s.breaks, p.pageBase, bs);
          // The document is one page: formatting on the other pages is not its to change.
          const lo = p.pageBase;
          const hi = p.pageBase + p.pageText.length;
          const engineSpans = normaliseSpans(spansOfRuns(p.runs))
            .filter((sp) => sp.end > lo && sp.start < hi)
            .map((sp) => ({ ...sp, start: Math.max(sp.start, lo), end: Math.min(sp.end, hi) }));
          const runsSet = diffRuns(engineSpans, docSpans);
          const hasBlockMarks = bm.leading !== undefined || bm.tracking !== undefined;
          if (Object.keys(blockPatch).length || runsSet.length) {
            const ok = await p.onFormat({
              ...(Object.keys(blockPatch).length ? { block: blockPatch } : {}),
              ...(runsSet.length ? { runs_set: runsSet } : {}),
            });
            if (gone(key)) return;
            if (!ok) rebuildFromEngine();
          }
          if (hasBlockMarks) stripBlockMarks(ed);
          setAllAlign(ed, align);
        } while (s.again);
      } finally {
        s.running = null;
      }
    }

    const flush = useCallback((): Promise<void> => {
      const s = state.current;
      const ed = editor;
      if (!ed) return Promise.resolve();
      clearTimeout(s.timer);
      // A flush already in flight picks the request up as one more pass, and settles after that pass has been answered.
      if (s.running) {
        s.again = true;
        return s.running;
      }
      let release: () => void = () => undefined;
      let fail: (e: unknown) => void = () => undefined;
      const gate = new Promise<void>((resolve, reject) => {
        release = resolve;
        fail = reject;
      });
      s.running = gate;
      void drain(ed).then(release, fail);
      return gate;
    }, [editor]);

    flushRef.current = flush;
    function schedule(ms: number): void {
      clearTimeout(state.current.timer);
      state.current.timer = setTimeout(() => void flushRef.current(), ms);
    }

    /** Replace the document with the engine's text, keeping the caret where it was. */
    function rebuildFromEngine(): void {
      state.current.docKey = '';
      sync(true);
    }

    /** Push the engine's state into the editor: rebuild the page, apply a text diff, or just refresh decorations. */
    function sync(keepCaret = false): void {
      const ed = editor;
      if (!ed || ed.isDestroyed) return;
      const s = state.current;
      // A press is under way (a click, or a drag-selection for formatting): ProseMirror puts the browser's selection back
      // to its own on every update, which drops what the pointer is selecting. Wait for the button to come up.
      if (s.pressed && !keepCaret) {
        s.syncLater = true;
        return;
      }
      const p = live.current;
      const bs = typeof p.block.size === 'number' ? p.block.size : 18;
      const spans = normaliseSpans(spansOfRuns(p.runs));
      const runsKey = JSON.stringify(spans);
      const breaks = splitLines(p.pageText).breaks;
      const sameDoc = s.docKey === p.docKey;
      const rebuild = () => {
        const sel = ed.state.selection;
        const selChar = mapperFor(ed).posToChar(sel.from);
        ed.commands.setContent(
          buildDocJson(p.pageText, p.pageBase, spans, bs, p.block.align ?? 'left'),
          { emitUpdate: false },
        );
        s.mapCache = null;
        s.breaks = breaks;
        s.base = p.pageBase;
        s.text = p.pageText;
        s.runsKey = runsKey;
        s.docKey = p.docKey;
        s.align = p.block.align ?? 'left';
        s.sent = null;
        if ((sameDoc || keepCaret) && ed.isEditable) {
          const pos = mapForDoc(ed.state.doc, breaks, p.pageBase).charToPos(selChar);
          ed.commands.setTextSelection(Math.min(pos, ed.state.doc.content.size - 1));
        }
      };
      if (s.docKey !== p.docKey || s.base !== p.pageBase) {
        rebuild();
      } else if (s.text !== p.pageText) {
        const docText = serialise(ed.state.doc);
        const same = diffAgainstEngine(p.pageText, docText) === null;
        // The answer to our own edit, with more typed since: the document already holds it.
        const ours = s.sent !== null && normaliseBreaks(p.pageText).norm === s.sent;
        if (same || ours) {
          s.text = p.pageText;
          s.breaks = breaks;
          s.mapCache = null;
        } else {
          const d = diffText(s.text, p.pageText);
          const simple =
            d && !/[\r\n]/.test(d.replacement) && !/[\r\n]/.test(s.text.slice(d.start, d.endA));
          if (d && simple) {
            const map = mapForDoc(ed.state.doc, s.breaks, s.base);
            const from = map.charToPos(s.base + d.start);
            const to = map.charToPos(s.base + d.endA);
            const tr = ed.state.tr;
            if (d.replacement) {
              const $from = ed.state.doc.resolve(from);
              tr.replaceWith(from, to, ed.schema.text(d.replacement, $from.marks()));
            } else tr.delete(from, to);
            tr.setMeta('composeSync', true);
            ed.view.dispatch(tr);
            s.text = p.pageText;
            s.breaks = breaks;
            s.mapCache = null;
            s.runsKey = '';
            // A change that is not the answer to our own edit (undo, redo): what we last sent is history now. Keeping it
            // made a redo back to that very text look like the echo of our edit, and the document never followed.
            s.sent = null;
          } else rebuild();
        }
      }
      if (s.runsKey !== runsKey) {
        const bsz = bs;
        const have = JSON.stringify(docToSpans(ed.state.doc, s.breaks, p.pageBase, bsz));
        const textInSync = diffAgainstEngine(p.pageText, serialise(ed.state.doc)) === null;
        if (have !== runsKey && !s.running && textInSync) rebuild();
        else s.runsKey = runsKey;
      }
      // The block's alignment changed from outside the sheet (the Effects drawer): the document follows it. Only a change of
      // the engine's value counts, so an alignment just chosen on the format bar is not overwritten before it is saved.
      const propAlign = p.block.align ?? 'left';
      if (s.align !== propAlign) {
        s.align = propAlign;
        setAllAlign(ed, propAlign);
      }
      // decorations
      const meta: MarksMeta = {
        marks: p.marks,
        effect: p.effect,
        context: p.context,
        breakLens: s.breaks,
        base: p.pageBase,
        focus:
          p.focusStart === null
            ? null
            : (() => {
                const i = tokenIndexAt(p.tokens, p.focusStart);
                const t = i === -1 ? null : p.tokens[i];
                return t && t.char_start === p.focusStart
                  ? { start: t.char_start, end: t.char_end }
                  : null;
              })(),
        pending: p.pending,
        hover: p.hoverRange,
      };
      const tr = ed.state.tr.setMeta(marksKey, meta).setMeta('composeSync', true);
      ed.view.dispatch(tr);
    }

    syncRef.current = sync;

    // Engine state in -> editor.
    useEffect(() => {
      sync();
    }, [
      editor,
      props.docKey,
      props.pageBase,
      props.pageText,
      props.runs,
      props.marks,
      props.effect,
      props.context,
      props.focusStart,
      props.hoverRange,
      props.pending,
      props.tokens,
      props.block.align,
      props.block.size,
    ]);

    useEffect(() => {
      editor?.setEditable(props.mode === 'edit');
      if (props.mode === 'swap') void flush();
    }, [editor, props.mode]);

    useEffect(() => {
      props.onEditorReady(editor);
      return () => props.onEditorReady(null);
    }, [editor]);

    // Leaving the page (another text, tab or screen) inside the debounce window still saves what was typed.
    useEffect(
      () => () => {
        const s = state.current;
        cancelAnimationFrame(s.raf);
        void flushRef.current();
      },
      [],
    );

    // ---- pointer and keyboard on the word targets (swap mode) --------------------------------------------------
    useEffect(() => {
      const ed = editor;
      if (!ed) return undefined;
      const dom = ed.view.dom as HTMLElement;

      const wordAtPoint = (x: number, y: number, target: EventTarget | null): WordHit | null => {
        const p = live.current;
        if (!(target instanceof Node) || !dom.contains(target)) return null;
        const pos = ed.view.posAtCoords({ left: x, top: y });
        if (!pos) return null;
        const c = mapperFor(ed).posToChar(pos.pos);
        let i = tokenIndexAt(p.tokens, c);
        const at = i === -1 ? undefined : p.tokens[i];
        if ((!at || !at.is_word) && c > 0) {
          const j = tokenIndexAt(p.tokens, c - 1);
          const prev = j === -1 ? undefined : p.tokens[j];
          if (prev && prev.is_word && prev.char_end === c) {
            try {
              const end = ed.view.coordsAtPos(mapperFor(ed).charToPos(prev.char_end));
              if (x <= end.right + 1 && y >= end.top - 4 && y <= end.bottom + 4) i = j;
            } catch {
              /* not laid out */
            }
          }
        }
        const t = i === -1 ? undefined : p.tokens[i];
        return t && t.is_word ? { index: i, token: t } : null;
      };

      wordAtRef.current = wordAtPoint;
      const onMove = (e: MouseEvent) => {
        const s = state.current;
        if (live.current.mode !== 'swap') return;
        // While a button is held the pointer is selecting text for formatting: a hover update now rebuilds the text
        // nodes under the selection (the word's decoration) and the browser drops the selection with them.
        if (s.pressed || e.buttons !== 0) return;
        const { clientX, clientY, target } = e;
        cancelAnimationFrame(s.raf);
        s.raf = requestAnimationFrame(() => {
          if (s.pressed) return;
          const hit = wordAtPoint(clientX, clientY, target);
          const idx = hit ? hit.index : -1;
          if (idx === s.lastHover) return;
          s.lastHover = idx;
          dom.style.cursor = hit ? 'pointer' : '';
          live.current.onHoverWord(hit);
        });
      };
      const onDown = (e: MouseEvent) => {
        if (e.button !== 0) return;
        const s = state.current;
        // A hover update queued by the last move would land after this press and rebuild the word's text nodes.
        cancelAnimationFrame(s.raf);
        s.pressed = true;
        s.downAt = { x: e.clientX, y: e.clientY };
      };
      const onUp = () => {
        const s = state.current;
        if (!s.pressed) return;
        s.pressed = false;
        // After ProseMirror has read the finished selection from the document.
        if (s.syncLater) {
          s.syncLater = false;
          setTimeout(() => syncRef.current(), 0);
        }
      };
      const onLeave = () => {
        state.current.lastHover = -1;
        live.current.onHoverWord(null);
      };
      const onClick = (e: MouseEvent) => {
        if (e.button !== 0 || live.current.mode !== 'swap') return;
        const s = state.current;
        const gesture = classifyGesture(s.downAt, { x: e.clientX, y: e.clientY });
        s.downAt = null;
        // A drag is a selection (for formatting, and for the structure highlight): it never swaps. A click that wobbled a
        // few pixels selected a sliver of the word by accident: that selection is dropped and the click swaps as usual.
        if (gesture === 'drag') return;
        if (!window.getSelection()?.isCollapsed) {
          const at = ed.state.selection.from;
          ed.commands.setTextSelection(at);
          window.getSelection()?.collapseToStart();
        }
        const hit = wordAtPoint(e.clientX, e.clientY, e.target);
        if (!hit) return;
        live.current.onFocusStart(hit.token.char_start);
        live.current.onCycle(hit, e.shiftKey ? -1 : 1);
      };
      // Right-click (or the Menu key, or Shift+F10) hands the word to the screen, which opens, switches or closes the one
      // word panel. Empty space and the edit-mode sheet pass null.
      const onContext = (e: MouseEvent) => {
        if (live.current.mode !== 'swap') {
          // Editing: a selection keeps the browser's own menu (cut, copy, paste); a bare word opens the word panel,
          // provided the page's words still match what is typed (the engine re-reads them after a pause).
          if (!window.getSelection()?.isCollapsed) {
            live.current.onContextWord(null);
            return;
          }
          const hit = wordAtPoint(e.clientX, e.clientY, e.target);
          let fresh = false;
          if (hit) {
            try {
              const m = mapperFor(ed);
              fresh =
                ed.state.doc.textBetween(
                  m.charToPos(hit.token.char_start),
                  m.charToPos(hit.token.char_end),
                ) === hit.token.text;
            } catch {
              fresh = false;
            }
          }
          if (hit && fresh) e.preventDefault();
          live.current.onContextWord(hit && fresh ? hit : null);
          return;
        }
        e.preventDefault();
        // A selected stretch: the right-click on it (or the Menu key with it selected) is the phrase's menu.
        if (!ed.state.selection.empty && live.current.onContextPhrase) {
          let onSelection = isKeyboardContextMenu(e);
          if (!onSelection) {
            const at = ed.view.posAtCoords({ left: e.clientX, top: e.clientY });
            const { from, to } = ed.state.selection;
            onSelection = Boolean(at && at.pos >= from && at.pos <= to);
          }
          if (onSelection) {
            live.current.onContextPhrase();
            return;
          }
        }
        if (isKeyboardContextMenu(e)) {
          let at = live.current.focusStart;
          // No current word yet: the panel opens on the first word of the page.
          if (at === null) {
            const first = moveFocus(1);
            at = first === -1 ? null : (live.current.tokens[first] as Token).char_start;
          }
          const i = at === null ? -1 : tokenIndexAt(live.current.tokens, at);
          const t = i === -1 ? undefined : live.current.tokens[i];
          live.current.onContextWord(t && t.is_word ? { index: i, token: t } : null);
        } else live.current.onContextWord(wordAtPoint(e.clientX, e.clientY, e.target));
      };
      /** Moves the current word one step; returns the token it landed on, or -1. */
      function moveFocus(dir: 1 | -1, vertical = false): number {
        const p = live.current;
        const cur = p.focusStart === null ? -1 : tokenIndexAt(p.tokens, p.focusStart);
        let next = -1;
        if (vertical && cur !== -1) {
          const t = p.tokens[cur] as Token;
          try {
            const r = ed.view.coordsAtPos(mapperFor(ed).charToPos(t.char_start));
            const h = Math.max(12, r.bottom - r.top);
            const hit = wordAtPoint(
              r.left + 2,
              dir === 1 ? r.bottom + h * 0.6 : r.top - h * 0.6,
              dom,
            );
            if (hit) next = hit.index;
          } catch {
            /* ignore */
          }
        }
        if (next === -1) {
          const lo = p.pageBase;
          const hi = p.pageBase + p.pageText.length;
          for (
            let i = (cur === -1 ? (dir === 1 ? -1 : p.tokens.length) : cur) + dir;
            i >= 0 && i < p.tokens.length;
            i += dir
          ) {
            const t = p.tokens[i] as Token;
            if (dir === 1 && t.char_start >= hi) break;
            if (dir === -1 && t.char_end <= lo) break;
            if (t.is_word && t.char_start >= lo && t.char_end <= hi) {
              next = i;
              break;
            }
          }
        }
        if (next !== -1) p.onFocusStart((p.tokens[next] as Token).char_start);
        return next;
      }
      const onKey = (e: KeyboardEvent) => {
        const p = live.current;
        if (p.mode !== 'swap' || e.ctrlKey || e.metaKey || e.altKey) return;
        // The sheet is read-only here: say why a typed letter did nothing, instead of ignoring it.
        if (e.key.length === 1 && e.key !== ' ') {
          p.onTypeHint?.();
          return;
        }
        const cur = p.focusStart === null ? -1 : tokenIndexAt(p.tokens, p.focusStart);
        switch (e.key) {
          case 'ArrowRight':
            e.preventDefault();
            moveFocus(1);
            break;
          case 'ArrowLeft':
            e.preventDefault();
            moveFocus(-1);
            break;
          case 'ArrowDown':
            e.preventDefault();
            moveFocus(1, true);
            break;
          case 'ArrowUp':
            e.preventDefault();
            moveFocus(-1, true);
            break;
          case 'Enter':
          case ' ':
            if (cur === -1) {
              e.preventDefault();
              moveFocus(1);
            } else {
              const t = p.tokens[cur] as Token;
              if (t.is_word) {
                e.preventDefault();
                p.onCycle({ index: cur, token: t }, e.shiftKey ? -1 : 1);
              }
            }
            break;
          case 'Escape':
            if (p.focusStart !== null) {
              // Handled here: it must not also leave focus mode.
              e.preventDefault();
              p.onFocusStart(null);
            }
            break;
          default:
            break;
        }
      };
      dom.addEventListener('mousedown', onDown, true);
      window.addEventListener('mouseup', onUp, true);
      dom.addEventListener('mousemove', onMove);
      dom.addEventListener('mouseleave', onLeave);
      dom.addEventListener('click', onClick);
      dom.addEventListener('contextmenu', onContext, true);
      dom.addEventListener('keydown', onKey);
      return () => {
        dom.removeEventListener('mousedown', onDown, true);
        window.removeEventListener('mouseup', onUp, true);
        dom.removeEventListener('mousemove', onMove);
        dom.removeEventListener('mouseleave', onLeave);
        dom.removeEventListener('click', onClick);
        dom.removeEventListener('contextmenu', onContext, true);
        dom.removeEventListener('keydown', onKey);
      };
    }, [editor, mapperFor]);

    useImperativeHandle(
      ref,
      () => ({
        editor,
        flush,
        focus: () => {
          if (editor && !editor.isDestroyed)
            (editor.view.dom as HTMLElement).focus({ preventScroll: true });
        },
        caretChar: () => (editor ? mapperFor(editor).posToChar(editor.state.selection.from) : null),
        selectionRect: () => (editor && !editor.isDestroyed ? selectionRectOf(editor) : null),
        wordAt: (x, y) => {
          if (!editor || editor.isDestroyed) return null;
          const dom = editor.view.dom as HTMLElement;
          return wordAtRef.current(x, y, document.elementFromPoint(x, y) ?? dom);
        },
        rectForChars: (start, end) => {
          if (!editor || editor.isDestroyed) return null;
          try {
            const map = mapperFor(editor);
            const a = editor.view.coordsAtPos(map.charToPos(start));
            const b = editor.view.coordsAtPos(map.charToPos(end), -1);
            return new DOMRect(a.left, a.top, Math.max(1, b.right - a.left), a.bottom - a.top);
          } catch {
            return null;
          }
        },
      }),
      [editor, flush, mapperFor, selectionRectOf],
    );

    const style = blockStyle(props.block as Record<string, unknown>) as CSSProperties;
    return (
      <div
        className={['cmp-prose', 'fx-scope', props.className].filter(Boolean).join(' ')}
        style={style}
        data-mode={props.mode}
        data-mark-style={props.effect.style}
      >
        <RichTextEditor editor={editor} label={props.label} />
      </div>
    );
  },
);
