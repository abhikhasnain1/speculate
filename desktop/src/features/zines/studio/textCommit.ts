// Turning a TipTap document back into the frame's delta, and the whole-frame editor behind the text toolbar.
//
// While you type, the real editor (TextEditor) is bound to the toolbar. When a text frame is only selected there is no
// caret, but the toolbar still has to work: a hidden editor holds the frame's text with everything selected, so the
// same FormatBar commands format the whole frame, and each change is one undo entry like any other command.
import { useEffect, useMemo, useRef } from 'react';
import type { Editor } from '@tiptap/core';
import { useEditor } from '@tiptap/react';
import { parseColor } from '../../../ui/color';
import { useRisoInks } from '../api';
import type { Colour, Delta, TextFrame } from '../model';
import { finishedSize } from '../model';
import { makeEnv } from '../render/env';
import type { RenderEnv } from '../render/env';
import { deltaToDoc, docToDelta } from '../render/richtext';
import type { TipTapNode } from '../render/richtext';
import { catalogueMap, rgbHex, toInkColour } from '../riso';
import * as ops from '../ops';
import { useDoc, useFits } from '../store';
import { PX_PER_MM } from './overlays';
import { createZineExtensions } from './fontSize';

/** CSS colour from the editor -> the stored colour (an ink in riso mode). */
function colourMapper(env: RenderEnv): (css: string) => Colour {
  return (css) => {
    let hex: string;
    try {
      const c = parseColor(css);
      hex = rgbHex(c.r, c.g, c.b);
    } catch {
      hex = '#111111';
    }
    return env.riso.enabled
      ? toInkColour(hex, env.riso.inks, env.riso.paper, env.cat)
      : hex.toLowerCase();
  };
}

/** The editor's content becomes the frame's delta (and first-paragraph alignment) in one undoable commit. */
export function commitEditorText(
  ed: Editor,
  frameId: string,
  basePx: number,
  env: RenderEnv,
  label: string,
  coalesce: string,
): Delta | null {
  const s = useDoc.getState();
  const page = s.pages[s.pageIndex];
  const current = page?.frames.find((f) => f.id === frameId);
  if (!current || current.type !== 'text' || current.locked) return null;
  const { delta, align } = docToDelta(ed.getJSON() as TipTapNode, basePx, colourMapper(env));
  s.commit(
    label,
    (pages) =>
      pages.map((p, i) =>
        i !== s.pageIndex
          ? p
          : ops.updateFrames(p, [frameId], (f) => ({
              delta,
              block:
                align && align !== (f as TextFrame).block?.align
                  ? { ...(f as TextFrame).block, align }
                  : (f as TextFrame).block,
            })),
      ),
    { coalesce },
  );
  return delta;
}

/** Base text size in px for converting FormatBar sizes to size steps. */
export function basePxOf(frame: TextFrame, fitSize: number | undefined, env: RenderEnv): number {
  return ((fitSize ?? frame.size) * env.pageW * PX_PER_MM) / 100;
}

/**
 * A hidden editor holding `frame`'s text, all selected, for formatting the whole frame without a caret. Null when no text
 * frame is given. Undo, redo and edits from elsewhere reload it, so it never drifts from the document.
 */
export function useWholeFrameEditor(frame: TextFrame | null): Editor | null {
  const zine = useDoc((s) => s.zine);
  const inks = useRisoInks().data;
  const cat = useMemo(() => catalogueMap(inks?.inks), [inks]);
  const env = useMemo(() => {
    const size = zine ? finishedSize(zine) : { w: 100, h: 100 };
    return makeEnv({
      zineId: zine?.id ?? '',
      pageW: size.w,
      pageH: size.h,
      riso: zine?.riso ?? { enabled: false, inks: [], paper: '#ffffff' },
      cat,
      mode: 'edit',
    });
  }, [zine, cat]);
  const fit = useFits((s) => (frame ? s.info[frame.id] : undefined));
  const extensions = useMemo(() => createZineExtensions(), []);
  const latest = useRef({ frame, env, fitSize: fit?.size });
  latest.current = { frame, env, fitSize: fit?.size };
  const mine = useRef<Delta | null>(null);

  const editor = useEditor(
    {
      extensions,
      content: frame ? (deltaToDoc(frame.delta, frame.block, env) as never) : '',
      onUpdate: ({ editor: ed }) => {
        const { frame: f, env: e, fitSize } = latest.current;
        if (!f) return;
        const d = commitEditorText(
          ed,
          f.id,
          basePxOf(f, fitSize, e),
          e,
          'Format text',
          `format:${f.id}`,
        );
        if (d) mine.current = d;
      },
    },
    [frame?.id],
  );

  // Load (and select) the frame's text whenever it is not the one this editor just wrote: first load, undo, redo.
  useEffect(() => {
    if (!editor || editor.isDestroyed || !frame) return;
    if (mine.current === frame.delta) return;
    editor.commands.setContent(deltaToDoc(frame.delta, frame.block, env) as never, {
      emitUpdate: false,
    });
    editor.commands.selectAll();
    mine.current = frame.delta;
  }, [editor, frame, env]);

  return frame && editor && !editor.isDestroyed ? editor : null;
}
