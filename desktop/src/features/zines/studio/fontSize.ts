// The text size a person sees and changes in the toolbar: points, as printed. A text frame has one size (stored in u,
// 1 % of the page width, and shrunk to fit when the frame is auto-fit); words inside it are bigger or smaller by a
// size step. So with no caret the control is the frame's size, and with a caret or a range it is the size of those
// words: the frame's effective size times their step. Either way the number is the real one, never a default.
import { useMemo } from 'react';
import { Extension } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import { collectTextStyle, createFormatExtensions } from '../../../ui';
import { finishedSize, isTextLike, ptToU, uToPt } from '../model';
import type { TextFrame, TextLike } from '../model';
import { useDoc, useFits, useView } from '../store';
import { PX_PER_PT } from '../units';
import { act } from './actions';
import type { SizeFieldControl } from './SizeField';
import type { ZineSizeControl } from './ZineFormatBar';
import { KeepLookWhenTyping } from './typeOver';

/** Any size from 1 pt to 999 pt, decimals included. There is no list of sizes and nothing snaps to one. */
export const MIN_PT = 1;
export const MAX_PT = 999;

export function clampPt(pt: number): number {
  return Math.max(MIN_PT, Math.min(MAX_PT, pt));
}
/** Plus and minus move one point from wherever the size is now (7.3 goes to 8.3), never to a "usual" size. */
export function stepPt(current: number, dir: 1 | -1): number {
  return clampPt(Math.round((current + dir) * 1000) / 1000);
}

const FAMILY_OF_BLOCK: Record<string, string> = {
  serif: 'Newsreader',
  sans: 'Inter',
  display: 'Fraunces',
  mono: 'JetBrains Mono',
};
/** The Font control's value for text that has no font of its own: the frame's block font. */
export function familyOfBlock(font: string | undefined): string {
  return FAMILY_OF_BLOCK[font ?? 'serif'] ?? 'Newsreader';
}

/** A `fontSize` mark value as a multiple of the frame's size: "1.25em" is 1.25, "16px" is 16 over the frame's px. */
export function sizeFactor(raw: string, basePx: number): number {
  if (!raw) return 1;
  const n = Number.parseFloat(raw);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return raw.endsWith('em') ? n : n / basePx;
}

/** The words' size as a multiple of the frame's, rounded where the stored value is (5 decimals). */
function roundFactor(f: number): number {
  return Math.round(f * 100000) / 100000;
}
/** Give the selected words an exact size, as a multiple of the frame's: 1 is the frame's own (no size of their own). */
export function setRangeFactor(ed: Editor, factor: number): boolean {
  const f = roundFactor(factor);
  if (f === 1) return ed.chain().focus().unsetFontSize().run();
  return ed.chain().focus().setFontSize(`${f}em`).run();
}

/** The frame being edited, in points: what a word size is a multiple of (the fitted size for an auto-fit frame). */
function editingBasePt(): number {
  const doc = useDoc.getState();
  const id = useView.getState().editingId;
  const f = doc.pages[doc.pageIndex]?.frames.find((x) => x.id === id);
  if (!f || !isTextLike(f) || !doc.zine) return 12;
  // A fixed frame's size is the stored one; only an auto-fit frame has a measured size of its own.
  const measured = f.fit === 'auto' ? useFits.getState().info[f.id]?.size : undefined;
  return uToPt(measured ?? f.size, finishedSize(doc.zine).w);
}

/** Step the selected words one point up or down from their current size (the frame itself is not touched). */
export function stepRangeSize(ed: Editor, dir: 1 | -1, basePt = editingBasePt()): boolean {
  const values = collectTextStyle(ed, 'fontSize');
  const basePx = basePt * PX_PER_PT;
  if (values.length > 1) return setRangeFactor(ed, stepPt(basePt, dir) / basePt); // mixed: from the frame's size
  const now = basePt * sizeFactor(values[0] ?? '', basePx);
  return setRangeFactor(ed, stepPt(now, dir) / basePt);
}

/** Mod+] and Mod+[ in a zine's text editor step the selected words by size step, as the toolbar's + and - do. */
export function createZineExtensions() {
  const base = createFormatExtensions({ defaultFontSize: 16 }).filter(
    (e) => e.name !== 'formatShortcuts',
  );
  return [
    ...base,
    KeepLookWhenTyping,
    Extension.create({
      name: 'zineSizeShortcuts',
      addKeyboardShortcuts() {
        return {
          'Mod-Shift-x': () => this.editor.chain().focus().toggleStrike().run(),
          'Mod-]': () => stepRangeSize(this.editor, 1),
          'Mod-[': () => stepRangeSize(this.editor, -1),
        };
      },
    }),
  ];
}

/**
 * The size control for a text frame. `editing` is true while there is a caret in the frame (the live editor is the
 * toolbar's): the control then speaks for the selected words. Otherwise it is the frame's own size.
 */
export function useZineSizeControl(frame: TextLike, editing: boolean): ZineSizeControl {
  const zine = useDoc((s) => s.zine);
  const fitSize = useFits((s) => s.info[frame.id]?.size);
  const pageW = zine ? finishedSize(zine).w : 100;
  const id = frame.id;
  const fit = frame.fit;
  const size = frame.size;
  return useMemo<ZineSizeControl>(() => {
    const basePt = uToPt(fit === 'auto' ? (fitSize ?? size) : size, pageW);
    const note = fit === 'auto' ? 'fitted' : undefined;
    const setFrame = (pt: number) => {
      act.update(
        { fit: 'fixed', size: ptToU(clampPt(pt), pageW) } as Partial<TextFrame>,
        'Font size',
        'size',
        [id],
      );
    };
    if (!editing)
      return {
        read: () => ({ value: basePt, note }),
        set: (_ed, pt) => setFrame(pt),
        step: (_ed, dir) => setFrame(stepPt(basePt, dir)),
      };
    const basePx = basePt * PX_PER_PT;
    return {
      read: (ed) => {
        const values = collectTextStyle(ed, 'fontSize');
        if (values.length > 1) return { value: null };
        return { value: basePt * sizeFactor(values[0] ?? '', basePx), note };
      },
      // The words take exactly the size typed, as a multiple of the frame's.
      set: (ed, pt) => void setRangeFactor(ed, clampPt(pt) / basePt),
      step: (ed, dir) => void stepRangeSize(ed, dir, basePt),
    };
  }, [id, fit, size, fitSize, pageW, editing]);
}

const NO_EDITOR = null as unknown as Editor;
/** The size box of a frame that has no text editor (a composition or context frame): the frame's size, in points. */
export function useFrameSizeField(frame: TextLike): SizeFieldControl {
  const ctl = useZineSizeControl(frame, false);
  const shown = ctl.read(NO_EDITOR);
  return {
    value: shown.value,
    note: shown.note,
    set: (pt) => ctl.set(NO_EDITOR, pt),
    step: (dir) => ctl.step(NO_EDITOR, dir),
  };
}
