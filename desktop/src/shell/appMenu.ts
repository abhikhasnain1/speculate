import { runEditCommand } from '../ui';
import type { EditCommand, MenuAction } from '../ui';
import type { MenuCommandId } from '../lib/platform';
import { runCommandForChord } from './commands';

/**
 * Edit > Undo, Redo and Select all: the screen in front gets them first (the studio undoes its frames, a list selects its
 * rows), and the focused field gets them when nothing in front wants them. Cut, Copy and Paste go to the page's own clipboard events,
 * which the studio listens to, so they need no routing.
 */
function editWith(chord: string, id: MenuCommandId, cmd: EditCommand): () => void {
  return () => {
    // The studio's frames, then the screen's own handlers (Compose, the lists), then the focused field.
    if (runCommandForChord(chord) || runEditCommand(cmd)) return;
    window.speculate?.runMenuCommand(id);
  };
}

/** One line of the app menu: a shell command (by id), a main-process command, or a function. */
export interface AppMenuEntry extends MenuAction {
  /** A command in the registry: its title and shortcut come from there when not set here. */
  commandId?: string;
  /** A command of the main process's native menu (Electron only). */
  native?: MenuCommandId;
  run?: () => void;
  /** A label that follows a preference (the menu shows it instead of `label`). */
  labelFor?: (p: { soundMuted: boolean }) => string;
  /** Only in the desktop app. */
  desktopOnly?: boolean;
  /** Only in a source run (not a packaged build). */
  devOnly?: boolean;
}

/**
 * The same commands the native menu has (File, Edit, View, Window) plus the app's own, as grouped sections of one
 * vertical menu. The native menu stays in the main process, hidden, so its accelerators work; this is how a
 * mouse user reaches the commands.
 */
export const APP_MENU: readonly AppMenuEntry[] = [
  { id: 'new.text', commandId: 'new.text', label: 'New text', icon: 'text-add', heading: 'File' },
  { id: 'new.project', commandId: 'new.project', label: 'New project…', icon: 'plus' },
  { id: 'new.zine', commandId: 'new.zine', label: 'New zine', icon: 'zines' },
  { id: 'new.import', commandId: 'new.import', label: 'Import sources…', icon: 'upload' },
  { id: 'quit', native: 'quit', label: 'Quit', desktopOnly: true, separatorBefore: true },

  {
    id: 'undo',
    run: editWith('Mod+Z', 'undo', 'undo'),
    label: 'Undo',
    shortcut: 'Mod+Z',
    desktopOnly: true,
    separatorBefore: true,
    heading: 'Edit',
  },
  {
    id: 'redo',
    run: editWith('Mod+Shift+Z', 'redo', 'redo'),
    label: 'Redo',
    shortcut: 'Mod+Shift+Z',
    desktopOnly: true,
  },
  { id: 'cut', native: 'cut', label: 'Cut', shortcut: 'Mod+X', desktopOnly: true },
  { id: 'copy', native: 'copy', label: 'Copy', shortcut: 'Mod+C', desktopOnly: true },
  { id: 'paste', native: 'paste', label: 'Paste', shortcut: 'Mod+V', desktopOnly: true },
  {
    id: 'selectAll',
    run: editWith('Mod+A', 'selectAll', 'selectAll'),
    label: 'Select all',
    shortcut: 'Mod+A',
    desktopOnly: true,
  },

  {
    id: 'view.palette',
    commandId: 'view.palette',
    label: 'Command palette',
    icon: 'command',
    separatorBefore: true,
    heading: 'View',
  },
  { id: 'view.search', commandId: 'view.search', label: 'Search your library', icon: 'search' },
  { id: 'view.rail', commandId: 'view.rail', label: 'Toggle sidebar', icon: 'panel-left' },
  { id: 'view.theme', commandId: 'view.theme', label: 'Switch theme', icon: 'sun' },
  {
    id: 'view.sound',
    commandId: 'view.sound',
    label: 'Mute sound',
    labelFor: (p) => (p.soundMuted ? 'Unmute sound' : 'Mute sound'),
    icon: 'volume',
  },
  { id: 'view.jobs', commandId: 'view.jobs', label: 'Show jobs', icon: 'clock' },
  { id: 'view.zoomIn', commandId: 'view.zoomIn', label: 'Zoom in', icon: 'plus' },
  { id: 'view.zoomOut', commandId: 'view.zoomOut', label: 'Zoom out', icon: 'minus' },
  { id: 'view.zoomReset', commandId: 'view.zoomReset', label: 'Actual size' },
  { id: 'reload', native: 'reload', label: 'Reload', shortcut: 'Mod+R', separatorBefore: true },
  {
    id: 'forceReload',
    native: 'forceReload',
    label: 'Force reload',
    shortcut: 'Mod+Shift+R',
    desktopOnly: true,
  },
  {
    id: 'toggleDevTools',
    native: 'toggleDevTools',
    label: 'Toggle developer tools',
    shortcut: 'Mod+Shift+I',
    desktopOnly: true,
    devOnly: true,
  },
  {
    id: 'toggleFullScreen',
    native: 'toggleFullScreen',
    label: 'Toggle full screen',
    shortcut: 'F11',
    desktopOnly: true,
  },

  {
    id: 'minimize',
    native: 'minimize',
    label: 'Minimize',
    desktopOnly: true,
    separatorBefore: true,
    heading: 'Window',
  },
  { id: 'close', native: 'close', label: 'Close window', desktopOnly: true },

  {
    id: 'nav.wiki',
    commandId: 'nav.wiki',
    label: 'Wiki',
    icon: 'help',
    separatorBefore: true,
    heading: 'Help',
  },
  { id: 'help.shortcuts', commandId: 'help.shortcuts', label: 'Keyboard shortcuts', icon: 'help' },
  { id: 'help.intro', commandId: 'help.intro', label: 'Show the welcome intro', icon: 'sparkles' },
  {
    id: 'engine.restart',
    commandId: 'engine.restart',
    label: 'Restart engine',
    icon: 'refresh',
    desktopOnly: true,
  },
];

export interface AppMenuEnv {
  /** Running inside Electron (`window.speculate` exists). */
  desktop: boolean;
  /** A packaged build: no developer tools. */
  packaged: boolean;
}

/** Pure: the entries that apply here. The first entry of a section keeps its heading and separator. */
export function visibleEntries(env: AppMenuEnv, entries = APP_MENU): AppMenuEntry[] {
  const kept = entries.filter(
    (e) => (env.desktop || !e.desktopOnly) && (!env.packaged || !e.devOnly),
  );
  // A section whose first line was dropped hands its heading and separator to the next line.
  const out: AppMenuEntry[] = [];
  let pending: { heading?: string; sep?: boolean } | null = null;
  for (const e of entries) {
    const keep = kept.includes(e);
    if (e.heading) pending = { heading: e.heading, sep: e.separatorBefore };
    if (!keep) continue;
    if (pending) {
      out.push({
        ...e,
        heading: pending.heading,
        separatorBefore: out.length > 0 && Boolean(pending.heading),
      });
      pending = null;
    } else out.push(e);
  }
  return out;
}
