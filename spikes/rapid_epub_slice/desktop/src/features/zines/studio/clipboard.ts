// Cut, copy and paste in the studio, through the page's own clipboard events so Ctrl+X, Ctrl+C and Ctrl+V, the Edit menu
// and the context menu all end up here. Frames are kept in the studio (so they paste onto any page or zine) and their
// plain text goes to the system clipboard too. A paste of something else becomes a frame: text a text frame, a picture a
// picture frame. In a text field none of this applies: the field cuts, copies and pastes by itself.
import { useEffect } from 'react';
import { ownsEditKeys } from '../../../ui/keyScope';
import { useDoc, useView } from '../store';
import { act, copiedFramesText, hasCopiedFrames } from './actions';
import { useAddPictures } from './images';
import { framesOpen, typing } from './scope';

/** Does the studio take this clipboard event? Not from a text field, a dialog or a preview, nor over selected text. */
function takes(e: ClipboardEvent, needsSelection: boolean): boolean {
  if (e.defaultPrevented || !framesOpen()) return false;
  const t = e.target as HTMLElement | null;
  if (ownsEditKeys(t)) return false;
  if (typing() || useView.getState().cropId) return false;
  if (needsSelection) {
    if (useDoc.getState().selection.length === 0) return false;
    // Words the person has highlighted somewhere on the page (a note, a label) are theirs to copy.
    if ((window.getSelection()?.toString() ?? '').trim()) return false;
  }
  return true;
}

export function useStudioClipboard(): void {
  const addPictures = useAddPictures();
  useEffect(() => {
    const onCopy = (e: ClipboardEvent, cut: boolean) => {
      if (!takes(e, true)) return;
      if (!act.copyFrames()) return;
      e.clipboardData?.setData('text/plain', copiedFramesText());
      e.preventDefault();
      if (cut) act.remove();
    };
    const copy = (e: ClipboardEvent) => onCopy(e, false);
    const cut = (e: ClipboardEvent) => onCopy(e, true);
    const paste = (e: ClipboardEvent) => {
      if (!takes(e, false)) return;
      const data = e.clipboardData;
      const text = data?.getData('text/plain') ?? '';
      const files = [...(data?.files ?? [])].filter((f) => f.type.startsWith('image/'));
      if (text.trim() && !(text === copiedFramesText() && hasCopiedFrames())) {
        e.preventDefault();
        act.pasteText(text);
      } else if (hasCopiedFrames() && (!files.length || text === copiedFramesText())) {
        e.preventDefault();
        act.pasteFrames();
      } else if (files.length) {
        e.preventDefault();
        void pastePictures(files, addPictures);
      }
    };
    document.addEventListener('copy', copy);
    document.addEventListener('cut', cut);
    document.addEventListener('paste', paste);
    return () => {
      document.removeEventListener('copy', copy);
      document.removeEventListener('cut', cut);
      document.removeEventListener('paste', paste);
    };
  }, [addPictures]);
}

/**
 * Pictures from the clipboard. The desktop app asks its main process to save the clipboard's picture to a file (a
 * screenshot has no path of its own), and the engine takes it like any chosen file. In a browser the file's name stands in.
 */
async function pastePictures(
  files: File[],
  addPictures: (paths?: string[]) => Promise<void>,
): Promise<void> {
  const platform = window.speculate;
  const paths = platform?.pastedPictures
    ? await platform.pastedPictures()
    : files.map((f) => f.name || 'pasted-picture.png');
  if (paths.length) await addPictures(paths);
}
