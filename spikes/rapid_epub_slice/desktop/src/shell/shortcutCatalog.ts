/**
 * Shortcuts that only exist on one screen. A screen registers its commands while it is open, so the shortcut sheet
 * could not list them from anywhere else (Settings, say). This catalogue names them all, with where each works.
 * When a screen's command is registered at the same time, the live command wins (title, shortcut) and this entry only
 * supplies the "Works in" note, so a rename in the screen shows up here too. Keep the ids equal to the real ones.
 */
export interface CatalogEntry {
  id: string;
  section: string;
  title: string;
  shortcut: string;
  /** Where it works, in plain words. */
  where: string;
}

const LISTS =
  'Library lists: Sources, Collections, Databases, Texts, Groups, Projects, Zines, Trash';
const STUDIO = 'Zine studio, with the canvas focused';
const STUDIO_ANYWHERE = 'Zine studio, anywhere except in a text box';

const studio = (id: string, title: string, shortcut: string, where = STUDIO): CatalogEntry => ({
  id: `zines.${id}`,
  section: 'Zine studio',
  title,
  shortcut,
  where,
});

export const SCREEN_SHORTCUTS: readonly CatalogEntry[] = [
  {
    id: 'view.focus',
    section: 'View',
    title: 'Toggle focus mode',
    shortcut: 'Mod+Alt+F',
    where: 'Compose and the zine studio',
  },
  { id: 'list.open', section: 'Lists', title: 'Open the row', shortcut: 'Enter', where: LISTS },
  { id: 'list.rename', section: 'Lists', title: 'Rename the row', shortcut: 'F2', where: LISTS },
  {
    id: 'list.delete',
    section: 'Lists',
    title: 'Move the selected rows to the Trash (Trash: delete forever)',
    shortcut: 'Delete',
    where: `${LISTS}. Works with the focus anywhere but in a text box, not only on a row`,
  },
  {
    id: 'list.undo',
    section: 'Lists',
    title: 'Take back the last delete (as the button on its notice does)',
    shortcut: 'Mod+Z',
    where: `${LISTS}, within a few seconds of the delete, with the focus anywhere but in a text box`,
  },
  {
    id: 'list.select-all',
    section: 'Lists',
    title: 'Select every row',
    shortcut: 'Mod+A',
    where: `${LISTS}. Works with the focus anywhere but in a text box`,
  },
  {
    id: 'list.select',
    section: 'Lists',
    title: 'Select or deselect the row',
    shortcut: 'Space',
    where: LISTS,
  },
  {
    id: 'list.move',
    section: 'Lists',
    title: 'Move to the next or previous row',
    shortcut: 'ArrowDown',
    where: LISTS,
  },
  {
    id: 'compose.effects',
    section: 'Compose',
    title: 'Effects…',
    shortcut: 'Mod+E',
    where: 'Compose',
  },
  {
    id: 'compose.passages',
    section: 'Compose',
    title: 'Show or hide passages',
    shortcut: 'Mod+P',
    where: 'Compose',
  },
  {
    id: 'compose.zoom-in',
    section: 'Compose',
    title: 'Zoom the page in',
    shortcut: 'Mod+=',
    where: 'Compose (instead of the interface size)',
  },
  {
    id: 'compose.zoom-out',
    section: 'Compose',
    title: 'Zoom the page out',
    shortcut: 'Mod+-',
    where: 'Compose (instead of the interface size)',
  },
  {
    id: 'compose.zoom-fit',
    section: 'Compose',
    title: 'Fit the page width',
    shortcut: 'Mod+0',
    where: 'Compose (instead of Actual size, the interface size)',
  },
  {
    id: 'compose.zoom-100',
    section: 'Compose',
    title: 'Zoom the page to 100%',
    shortcut: 'Mod+1',
    where: 'Compose (instead of Go to Sources; everywhere else Ctrl+1 still goes to Sources)',
  },
  {
    id: 'compose.word-panel',
    section: 'Compose',
    title: 'Open the word panel on the current word',
    shortcut: 'Shift+F10',
    where: 'Compose, Swap words',
  },
  {
    id: 'compose.focus',
    section: 'Compose',
    title: 'Focus mode',
    shortcut: 'F11',
    where: 'Compose',
  },
  {
    id: 'compose.page',
    section: 'Compose',
    title: 'Next page',
    shortcut: 'Alt+ArrowRight',
    where: 'Compose',
  },
  {
    id: 'compose.page-back',
    section: 'Compose',
    title: 'Previous page',
    shortcut: 'Alt+ArrowLeft',
    where: 'Compose',
  },
  {
    id: 'compose.undo',
    section: 'Compose',
    title: 'Undo the last change',
    shortcut: 'Mod+Z',
    where: 'Compose, with the focus anywhere but in a text box; not while a dialog or menu is open',
  },
  {
    id: 'compose.redo',
    section: 'Compose',
    title: 'Redo the change you undid',
    shortcut: 'Mod+Shift+Z',
    where: 'Compose, with the focus anywhere but in a text box; not while a dialog or menu is open',
  },
  {
    id: 'compose.redo-y',
    section: 'Compose',
    title: 'Redo the change you undid',
    shortcut: 'Mod+Y',
    where: 'Compose, with the focus anywhere but in a text box; not while a dialog or menu is open',
  },
  {
    id: 'observe.focus-query',
    section: 'Observe',
    title: 'Observe: focus the query',
    shortcut: '/',
    where: 'Observe',
  },
  {
    id: 'observe.history-back',
    section: 'Observe',
    title: 'Observe: back to the previous query',
    shortcut: 'Alt+Left',
    where:
      'Observe, not while typing or with a dialog or menu open (on a focused Compare cell, Alt+arrows move the cell)',
  },
  {
    id: 'observe.history-forward',
    section: 'Observe',
    title: 'Observe: forward to the next query',
    shortcut: 'Alt+Right',
    where: 'Observe, not while typing or with a dialog or menu open',
  },
  {
    id: 'observe.cell-delete',
    section: 'Observe',
    title: 'Observe: remove the focused compare cell',
    shortcut: 'Delete',
    where: 'Observe, Compare, with the header of the cell focused',
  },
  {
    id: 'observe.example-delete',
    section: 'Observe',
    title: 'Observe: take the focused example out of a label',
    shortcut: 'Delete',
    where: 'Observe, Labels, editing the examples of a label',
  },
  studio('undo', 'Undo', 'Mod+Z', STUDIO_ANYWHERE),
  studio('redo', 'Redo', 'Mod+Shift+Z', STUDIO_ANYWHERE),
  studio('redo-y', 'Redo', 'Mod+Y', STUDIO_ANYWHERE),
  studio('cut', 'Cut frames', 'Mod+X', STUDIO_ANYWHERE),
  studio('copy', 'Copy frames', 'Mod+C', STUDIO_ANYWHERE),
  studio('paste', 'Paste frames, text or a picture', 'Mod+V', STUDIO_ANYWHERE),
  studio('delete', 'Delete selection', 'Delete', STUDIO_ANYWHERE),
  studio('backspace', 'Delete selection', 'Backspace', STUDIO_ANYWHERE),
  studio('left', 'Nudge left', 'ArrowLeft'),
  studio('sleft', 'Nudge left by 10', 'Shift+ArrowLeft'),
  studio('duplicate', 'Duplicate', 'Mod+D', STUDIO_ANYWHERE),
  studio('group', 'Group', 'Mod+G', STUDIO_ANYWHERE),
  studio('ungroup', 'Ungroup', 'Mod+Shift+G', STUDIO_ANYWHERE),
  studio('forward', 'Bring forward', 'Mod+]', STUDIO_ANYWHERE),
  studio('backward', 'Send backward', 'Mod+[', STUDIO_ANYWHERE),
  studio('front', 'Bring to front', 'Mod+Shift+}', STUDIO_ANYWHERE),
  studio('back', 'Send to back', 'Mod+Shift+{', STUDIO_ANYWHERE),
  studio('lock', 'Lock or unlock', 'Mod+L', STUDIO_ANYWHERE),
  studio('hide', 'Hide selection', 'Mod+Shift+H', STUDIO_ANYWHERE),
  studio('copy-style', 'Copy style', 'Mod+Alt+C', STUDIO_ANYWHERE),
  studio('paste-style', 'Paste style', 'Mod+Alt+V', STUDIO_ANYWHERE),
  studio('select-all', 'Select all on page', 'Mod+A', STUDIO_ANYWHERE),
  studio('next-frame', 'Select next frame', 'Tab'),
  studio('deselect', 'Deselect, or leave the tool or preview', 'Escape'),
  studio('enter', 'Edit text, crop or choose picture', 'Enter'),
  studio('tool-select', 'Select tool', 'V'),
  studio('tool-text', 'Text tool', 'T'),
  studio('tool-shape', 'Shape tool', 'R'),
  studio('tool-image', 'Picture tool', 'I'),
  studio('tool-hand', 'Hand tool', 'H'),
  studio('rulers', 'Show or hide rulers', 'Mod+R', 'Zine studio'),
  studio('riso-preview', 'Riso preview', 'Alt+R', 'Zine studio'),
  studio('print-preview', 'Print preview', 'Mod+Alt+P', 'Zine studio'),
  studio('export', 'Export…', 'Mod+Shift+E', 'Zine studio'),
  studio('prev-page', 'Previous page', 'PageUp', 'Zine studio'),
  studio('next-page', 'Next page', 'PageDown', 'Zine studio'),
  {
    id: 'zines.zoom-fit',
    section: 'Zine studio',
    title: 'Fit the page in the window',
    shortcut: 'Mod+0',
    where: 'Zine studio',
  },
  {
    id: 'zines.zoom-100',
    section: 'Zine studio',
    title: 'Zoom to 100%',
    shortcut: 'Mod+1',
    where: 'Zine studio (instead of Go to Sources; everywhere else Ctrl+1 still goes to Sources)',
  },
];
