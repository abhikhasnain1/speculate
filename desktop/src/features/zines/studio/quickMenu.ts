// The right-click quick menu: Duplicate, Bring to front, Crop, Fit, Copy style, Paste style, Delete.
import type { MenuAction } from '../../../ui';
import type { Frame } from '../model';
import { selectedFrames, useDoc, useView } from '../store';
import { act } from './actions';

let styleClipboard: Record<string, unknown> | null = null;
export function hasCopiedStyle(): boolean {
  return styleClipboard !== null;
}
export function copySelectionStyle(): void {
  styleClipboard = act.copyStyle();
}
export function pasteSelectionStyle(): void {
  if (styleClipboard) act.pasteStyle(styleClipboard);
}

export function quickMenuActions(frames: readonly Frame[]): MenuAction[] {
  if (!frames.length)
    return [{ id: 'paste-style', label: 'Paste style', disabledReason: 'Select something first.' }];
  const image = frames.length === 1 && frames[0]!.type === 'image' ? frames[0] : undefined;
  const locked = frames.every((f) => f.locked);
  const out: MenuAction[] = [
    { id: 'duplicate', label: 'Duplicate', shortcut: 'Mod+D' },
    { id: 'front', label: 'Bring to front', shortcut: 'Mod+Shift+]' },
    { id: 'back', label: 'Send to back', shortcut: 'Mod+Shift+[' },
  ];
  if (image) {
    out.push({
      id: 'crop',
      label: 'Crop',
      shortcut: 'Enter',
      separatorBefore: true,
      disabledReason: image.asset_id ? undefined : 'Add a picture first.',
    });
    out.push({ id: 'fit-cover', label: 'Fit: fill the frame' });
    out.push({ id: 'fit-contain', label: 'Fit: show the whole picture' });
  }
  out.push({ id: 'copy-style', label: 'Copy style', separatorBefore: true });
  out.push({
    id: 'paste-style',
    label: 'Paste style',
    disabledReason: styleClipboard ? undefined : 'Copy a style first.',
  });
  out.push({ id: 'lock', label: locked ? 'Unlock' : 'Lock', separatorBefore: true });
  out.push({ id: 'delete', label: 'Delete', shortcut: 'Delete', danger: true });
  return out;
}

export function runQuickAction(id: string): void {
  const frames = selectedFrames(useDoc.getState());
  switch (id) {
    case 'duplicate':
      return act.duplicate();
    case 'front':
      return act.reorder('front');
    case 'back':
      return act.reorder('back');
    case 'crop':
      if (frames[0]) useView.getState().set({ cropId: frames[0].id });
      return;
    case 'fit-cover':
      return act.update({ fit: 'cover' } as Partial<Frame>, 'Fit picture');
    case 'fit-contain':
      return act.update({ fit: 'contain' } as Partial<Frame>, 'Fit picture');
    case 'copy-style':
      return copySelectionStyle();
    case 'paste-style':
      return pasteSelectionStyle();
    case 'lock':
      return act.lock(!frames.every((f) => f.locked));
    case 'delete':
      return act.remove();
  }
}

export function useQuickMenu() {
  const pages = useDoc((s) => s.pages);
  const pageIndex = useDoc((s) => s.pageIndex);
  const selection = useDoc((s) => s.selection);
  const frames = (pages[pageIndex]?.frames ?? []).filter((f) => selection.includes(f.id));
  return { actions: quickMenuActions(frames), onAction: runQuickAction };
}
