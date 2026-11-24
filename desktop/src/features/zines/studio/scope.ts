// When do the studio's keyboard shortcuts apply? Not while you type, and not while a dialog or menu owns the keyboard.
// Commands that act on frames (undo, cut, copy, paste, duplicate, delete, select all, group, order) work from anywhere
// else, the side panel and the headers included; keys that buttons and lists use themselves (arrows, Tab, Enter and
// the single-letter tools) stay with the canvas. Frame commands also wait while a preview (print or riso) is shown,
// because the frames they would change are not the ones on screen.
import { ownsEditKeys, popupOpen } from '../../../ui/keyScope';
import { useDoc, useView } from '../store';

export function typing(): boolean {
  return ownsEditKeys(document.activeElement);
}
/**
 * A dialog, menu or sheet owns the keyboard while it is open. The Layers list is a listbox that is always on screen
 * while its tab is open: it is part of the page, not a popup, and must not silence every shortcut.
 */
export function overlayOpen(): boolean {
  return popupOpen();
}
/** Focus is on the canvas, its floating tools or the page itself (nothing in particular focused counts as the page). */
export function onStage(): boolean {
  const el = document.activeElement as HTMLElement | null;
  return !el || el === document.body || !!el.closest('.studio-main');
}
/** Nobody else wants the keys: not typing, not editing text, no dialog, and the document accepts edits. */
export function idle(): boolean {
  return !typing() && !useView.getState().editingId && !overlayOpen() && !useDoc.getState().frozen;
}
/** Canvas shortcuts: idle, focus on the canvas or page, and the real pages (not a preview) on screen. */
export function free(): boolean {
  return (
    idle() && onStage() && useView.getState().previewMode === 'none' && !useView.getState().turning
  );
}
/** Frame commands: `free` with something selected. */
export function hasSelection(): boolean {
  return free() && useDoc.getState().selection.length > 0;
}
/** The pages are the thing on screen and nobody is typing: the frame commands apply wherever focus is. */
export function framesOpen(): boolean {
  const v = useView.getState();
  return idle() && v.previewMode === 'none' && !v.turning;
}
/** Frame commands that work from the side panel and the headers too, with something selected. */
export function hasFrames(): boolean {
  return framesOpen() && useDoc.getState().selection.length > 0;
}
