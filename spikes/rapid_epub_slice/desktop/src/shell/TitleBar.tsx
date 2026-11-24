import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MenuCommandId } from '../lib/platform';
import { Icon, IconButton, Kbd, Menu } from '../ui';
import type { MenuAction } from '../ui';
import { visibleEntries } from './appMenu';
import type { AppMenuEntry } from './appMenu';
import { getCommands, runCommand } from './commands';
import { usePrefs } from './prefs';
import { openPalette } from './shellState';
import { SoundButton, ThemeButton } from './TitleBarTools';
import { TITLE_BAR_HEIGHT_CSS } from './windowChrome';

/** Run a command of the desktop app's native (hidden) menu; in a plain browser only Reload has an equivalent. */
function runNative(id: MenuCommandId): void {
  if (window.speculate?.runMenuCommand) window.speculate.runMenuCommand(id);
  else if (id === 'reload' || id === 'forceReload') window.location.reload();
}

/** True when the system draws its window controls over the right end of the page (Windows, Linux). */
function useControlsOverlay(): boolean {
  const [on, setOn] = useState(() => navigator.windowControlsOverlay?.visible ?? false);
  useEffect(() => {
    const overlay = navigator.windowControlsOverlay;
    if (!overlay) return undefined;
    const update = () => setOn(overlay.visible);
    update();
    overlay.addEventListener('geometrychange', update);
    return () => overlay.removeEventListener('geometrychange', update);
  }, []);
  return on;
}

/** The menu button and its vertical menu: every command the native menu has, plus the app's own. */
function AppMenu() {
  const [packaged, setPackaged] = useState(true);
  const desktop = Boolean(window.speculate);
  useEffect(() => {
    void window.speculate
      ?.appInfo?.()
      .then((i) => setPackaged(i.packaged))
      .catch(() => undefined);
  }, []);
  // Edit commands act on the focused field. The menu takes focus while it is open, so remember where it was and give
  // it back before the command runs.
  const before = useRef<HTMLElement | null>(null);
  const pending = useRef<(() => void) | null>(null);
  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && !t.closest('.sp-titlebar, .sp-menu')) before.current = t;
    };
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, []);

  const soundMuted = usePrefs((p) => p.soundMuted);
  const entries = useMemo(() => visibleEntries({ desktop, packaged }), [desktop, packaged]);
  const byId = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries]);
  const actions: MenuAction[] = entries.map((e) => {
    const cmd = e.commandId ? getCommands().find((c) => c.id === e.commandId) : undefined;
    return {
      id: e.id,
      label: e.labelFor?.({ soundMuted }) ?? e.label,
      icon: e.id === 'view.sound' && soundMuted ? 'volume-off' : e.icon,
      shortcut: e.shortcut ?? cmd?.shortcut,
      separatorBefore: e.separatorBefore,
      heading: e.heading,
      disabledReason: cmd?.disabledReason,
    };
  });
  const run = useCallback((e: AppMenuEntry) => {
    if (e.native) runNative(e.native);
    else if (e.commandId) {
      const cmd = getCommands().find((c) => c.id === e.commandId);
      if (cmd) runCommand(cmd);
    } else e.run?.();
  }, []);
  return (
    <Menu
      actions={actions}
      align="end"
      onAction={(id) => {
        const e = byId.get(id);
        if (e) pending.current = () => run(e);
      }}
      onCloseAutoFocus={(ev) => {
        const go = pending.current;
        pending.current = null;
        if (!go) return;
        ev.preventDefault();
        before.current?.focus();
        window.setTimeout(go, 0);
      }}
    >
      <IconButton
        icon="menu"
        label="Menu"
        size="lg"
        style={{ width: 40, height: '100%' }}
        className="sp-titlebar__menu"
        data-testid="app-menu"
      />
    </Menu>
  );
}

/**
 * The top bar of the window: the always-visible search and command trigger, the theme and sound buttons, and the Menu
 * button next to the system window controls. The empty space drags the window.
 */
export function TitleBar() {
  const overlay = useControlsOverlay();
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--sp-titlebar-h', TITLE_BAR_HEIGHT_CSS);
    return () => void root.style.removeProperty('--sp-titlebar-h');
  }, []);
  return (
    <header className="sp-titlebar" data-testid="titlebar" data-overlay={overlay || undefined}>
      <div className="sp-titlebar__center">
        <button
          type="button"
          className="sp-titlebar__search"
          data-testid="titlebar-search"
          aria-keyshortcuts="Control+K"
          onClick={() => openPalette('all')}
        >
          <Icon name="search" size={16} />
          <span className="sp-titlebar__search-text">Search or run a command</span>
          <Kbd shortcut="Mod+K" />
        </button>
        <button
          type="button"
          className="sp-titlebar__lib"
          data-testid="titlebar-library-search"
          aria-keyshortcuts="Control+Shift+F"
          onClick={() => openPalette('search')}
        >
          <span className="sp-titlebar__lib-text">Library search</span>
          <Kbd shortcut="Mod+Shift+F" />
        </button>
      </div>
      <div className="sp-titlebar__tools">
        <ThemeButton />
        <SoundButton />
      </div>
      <AppMenu />
    </header>
  );
}
