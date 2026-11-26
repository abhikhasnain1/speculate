// In-place editing of a text frame: TipTap with the shared FormatBar extensions, laid out inside the same scaled page
// as the display output, so the text does not jump when editing starts or stops.
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import type { Editor } from '@tiptap/core';
import { EditorContent, useEditor } from '@tiptap/react';
import { formatEditorProps } from '../../../ui';
import type { TextFrame } from '../model';
import { useRenderEnv } from '../render/env';
import { deltaToDoc } from '../render/richtext';
import { useFits, useView } from '../store';
import { commitEditorText } from './textCommit';
import { PX_PER_MM } from './overlays';
import { createZineExtensions } from './fontSize';
import { typeOver } from './typeOver';

export const useActiveEditor = create<{ editor: Editor | null; set: (e: Editor | null) => void }>(
  (set) => ({
    editor: null,
    set: (editor) => set({ editor }),
  }),
);

// Keys typed between entering edit mode (double click, Enter, Add text) and the editor being settled used to land on
// nothing, or in an editor that was then replaced: the first letters of a word were lost. From the moment editing starts,
// plain keys are taken here: held until the editor exists, typed into it by command for a moment after (the editor can
// be rebuilt once while the frame's first edit settles), then left to the editor itself.
const GRACE_MS = 600;
let held = '';
let armed: ReturnType<typeof setTimeout> | null = null;
function disarm() {
  held = '';
  if (armed) clearTimeout(armed);
  armed = null;
  document.removeEventListener('keydown', hold, true);
}
function hold(e: KeyboardEvent) {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target as HTMLElement | null;
  if (t?.closest?.('input, textarea, select')) return;
  const ed = useActiveEditor.getState().editor;
  const live = ed && !ed.isDestroyed ? ed : null;
  if (e.key.length === 1) {
    if (live) {
      live.commands.focus();
      if (!typeOver(live.view, e.key)) live.commands.insertContent(e.key);
    } else held += e.key;
  } else if (e.key === 'Backspace' && !live) held = held.slice(0, -1);
  else return;
  e.preventDefault();
  e.stopPropagation();
}
function arm(ms: number) {
  if (armed) clearTimeout(armed);
  document.addEventListener('keydown', hold, true);
  armed = setTimeout(disarm, ms);
}
let wasEditing: string | null = null;
useView.subscribe((s) => {
  if (s.editingId && s.editingId !== wasEditing) {
    disarm();
    arm(3000);
  } else if (!s.editingId) disarm();
  wasEditing = s.editingId;
});
/** Focus the new editor and type what was held while it was being made. */
function takeHeld(ed: Editor) {
  const text = held;
  held = '';
  ed.commands.focus('end');
  if (text) ed.commands.insertContent(text);
  arm(GRACE_MS);
}

export function TextEditor({ frame }: { frame: TextFrame }) {
  const env = useRenderEnv();
  const extensions = useMemo(() => createZineExtensions(), []);
  const setActive = useActiveEditor((s) => s.set);
  const fit = useFits((s) => s.info[frame.id]);
  const basePx = ((fit?.size ?? frame.size) * env.pageW * PX_PER_MM) / 100;

  const editor = useEditor(
    {
      extensions,
      content: deltaToDoc(frame.delta, frame.block, env) as never,
      autofocus: 'end',
      onCreate: ({ editor: ed }) => {
        // A new, empty box starts in the default text style: no mark carried over from whatever was typed before.
        if (!frame.delta.text) ed.view.dispatch(ed.state.tr.setStoredMarks([]));
        takeHeld(ed);
      },
      editorProps: {
        ...formatEditorProps(`${frame.name || 'Text'} frame`),
        handleKeyDown: (_v, e) => {
          if (e.key === 'Escape') {
            useView.getState().set({ editingId: null });
            return true;
          }
          return false;
        },
      },
      onUpdate: ({ editor: ed }) =>
        void commitEditorText(ed, frame.id, basePx, env, 'Edit text', `text:${frame.id}`),
    },
    [],
  );

  useEffect(() => {
    setActive(editor);
    return () => setActive(null);
  }, [editor, setActive]);

  return <EditorContent editor={editor} className="studio-editor" />;
}
