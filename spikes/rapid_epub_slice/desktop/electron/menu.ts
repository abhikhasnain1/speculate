import type { MenuItemConstructorOptions } from 'electron';
import type { MenuCommandId } from '../src/lib/platform';

/**
 * The application menu. On Windows and Linux it is never drawn (the window has a custom title bar and the renderer
 * shows the same commands in its own menu) but it stays set, so its accelerators keep working: Reload, full screen,
 * Close, Quit, and the developer tools in a source run. Zoom is not here: interface size is a preference the
 * renderer owns (Ctrl+= / Ctrl+- / Ctrl+0), so a native zoom could not drift away from the Settings value.
 */
export function buildMenuTemplate(options: {
  packaged: boolean;
  mac: boolean;
}): MenuItemConstructorOptions[] {
  const { packaged, mac } = options;
  const view: MenuItemConstructorOptions[] = [
    { role: 'reload' },
    { role: 'forceReload' },
    ...(packaged ? [] : [{ role: 'toggleDevTools' } as MenuItemConstructorOptions]),
    { type: 'separator' },
    { role: 'togglefullscreen' },
  ];
  return [
    ...(mac ? [{ role: 'appMenu' } as MenuItemConstructorOptions] : []),
    { label: 'File', submenu: [mac ? { role: 'close' } : { role: 'quit' }] },
    { role: 'editMenu' },
    { label: 'View', submenu: view },
    { role: 'windowMenu' },
  ];
}

/** What the renderer's menu may ask the main process to do. Anything else is refused. */
export const MENU_COMMANDS: readonly MenuCommandId[] = [
  'undo',
  'redo',
  'cut',
  'copy',
  'paste',
  'selectAll',
  'reload',
  'forceReload',
  'toggleDevTools',
  'toggleFullScreen',
  'minimize',
  'close',
  'quit',
];

export function isMenuCommand(id: unknown): id is MenuCommandId {
  return typeof id === 'string' && (MENU_COMMANDS as readonly string[]).includes(id);
}

/** Colours the renderer may give the native window controls: #rgb(a) hex or rgb()/rgba(). */
export function isSafeColor(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    (/^#[0-9a-f]{3,8}$/i.test(value) || /^rgba?\(\s*[\d.\s,%/]+\)$/i.test(value))
  );
}
