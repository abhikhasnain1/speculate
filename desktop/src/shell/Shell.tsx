import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { IconButton, Toaster, bindEditKeys, toast } from '../ui';
import type { Command } from '../ui';
import { navigate, useRoute } from '../app/router';
import { errorMessage } from './errors';
import { bindGlobalShortcuts, useCommands } from './commands';
import { CommandPalette } from './CommandPalette';
import { DropOverlay } from './DropOverlay';
import { EngineBanner, EngineStatusBadge, useEngineStatus } from './EngineBanner';
import { JobsSheet } from './JobsSheet';
import { NAV_GROUPS, NAV_PINNED, NAV_TOP, SETTINGS_SECTIONS, spaceFor } from './nav';
import type { NavItem } from './nav';
import { rememberSpaceRoute } from './spaces';
import { useSpaceNavigation } from './useSpaceNavigation';
import { useJobToasts } from './jobs';
import { wikiCommands } from '../features/wiki/commands';
import { ActiveProjectProvider } from './project';
import { bindPrefsToWindow, nextTheme, prefsStore, stepZoom, usePrefs } from './prefs';
import { RAIL_COLLAPSED_PX, RAIL_EXPANDED_PX, Rail } from './Rail';
import { SearchPage } from './SearchPage';
import { ShortcutSheet } from './ShortcutSheet';
import { openPalette, shellStore } from './shellState';
import { bindSound } from './sound';
import { TitleBar } from './TitleBar';
import { bindTitleBarColors } from './windowChrome';

/** Routes that are never the "where I was" on relaunch: the user wants to come back to their work, not to Settings. */
const NO_RECORD = ['/', '/search', '/kit', '/settings', '/trash'];
/** Below this width (CSS px) the sidebar is icons only; the toggle then opens it over the content. */
export const NARROW_PX = 900;
/** Width of the strip left in the sidebar's place when a studio screen hides it. */
export const REVEAL_STRIP_PX = 48;
let booted = false;

/** Pure: the window title. */
export function windowTitle(documentName: string | null, space: string): string {
  return documentName && documentName !== space
    ? `${documentName} — ${space} · Speculate`
    : `${space} · Speculate`;
}

/** Pure: true when the app should jump to the last route on launch. */
export function shouldResume(path: string, firstRun: boolean, lastRoute: string | null): boolean {
  return path === '/' && !firstRun && Boolean(lastRoute) && lastRoute !== '/';
}

/** True when the window is narrow enough that the sidebar cannot take its full width. */
export function isNarrowNow(): boolean {
  return window.matchMedia?.(`(max-width: ${NARROW_PX - 1}px)`)?.matches ?? false;
}

/**
 * The sidebar toggle. Studio screens hide the sidebar completely. In a narrow window (small window, large interface
 * size) the sidebar is icons only, so the toggle opens the full one over the content instead of doing nothing.
 * Otherwise it flips the remembered Expanded/Collapsed preference.
 */
export function toggleRail(): void {
  const s = shellStore.get();
  if (s.studio) shellStore.set({ railHidden: !s.railHidden });
  else if (isNarrowNow()) shellStore.set({ railOverlay: !s.railOverlay });
  else prefsStore.set({ railCollapsed: !prefsStore.get().railCollapsed });
}

async function restartEngine(): Promise<void> {
  try {
    await window.speculate?.restartEngine();
    toast({ title: 'Engine restarted', tone: 'success' });
  } catch (e) {
    toast({
      title: 'Could not restart the engine',
      description: errorMessage(e),
      tone: 'danger',
    });
  }
}

function cycleTheme(): void {
  prefsStore.set({ theme: nextTheme(prefsStore.get().theme) });
}

function shellCommands(goToSpace: (item: NavItem) => void): Command[] {
  const nav: Command[] = [...NAV_TOP, ...NAV_GROUPS.flatMap((g) => g.items), ...NAV_PINNED].map(
    (i) => ({
      id: `nav.${i.id}`,
      title: `Go to ${i.label}`,
      section: 'Navigate',
      icon: i.icon,
      shortcut: i.shortcut,
      keywords: ['open', 'show', i.label],
      run: () => goToSpace(i),
    }),
  );
  return [
    ...nav,
    {
      id: 'nav.welcome',
      title: 'Go to Welcome',
      section: 'Navigate',
      icon: 'sparkles',
      run: () => navigate('/'),
    },
    {
      id: 'help.intro',
      title: 'Show the welcome intro',
      section: 'Help',
      icon: 'sparkles',
      keywords: ['welcome', 'first run', 'tour', 'introduction', 'how it works'],
      run: () => {
        prefsStore.set({ firstRun: true });
        navigate('/');
      },
    },
    ...wikiCommands(),
    ...SETTINGS_SECTIONS.map((s): Command => ({
      id: `settings.${s.id}`,
      title: `Settings: ${s.label}`,
      section: 'Navigate',
      icon: 'settings',
      keywords: ['preferences', 'options', s.label],
      run: () => navigate(`/settings?section=${s.id}`),
    })),
    {
      id: 'new.import',
      title: 'Import sources…',
      section: 'New and Import',
      icon: 'upload',
      shortcut: 'Mod+I',
      keywords: ['add', 'files', 'epub', 'pdf'],
      run: () => navigate('/sources?import=1'),
    },
    {
      id: 'new.text',
      title: 'New text',
      section: 'New and Import',
      icon: 'text-add',
      run: () => navigate('/texts?new=1'),
    },
    {
      id: 'new.project',
      title: 'New project…',
      section: 'New and Import',
      icon: 'plus',
      run: () => navigate('/projects?new=1'),
    },
    {
      id: 'new.import-project',
      title: 'Import project…',
      section: 'New and Import',
      icon: 'upload',
      keywords: ['open', 'speculate file', 'receive', 'archive'],
      run: () => navigate('/projects?import=1'),
    },
    {
      id: 'new.zine',
      title: 'New zine',
      section: 'New and Import',
      icon: 'zines',
      run: () => navigate('/zines?new=1'),
    },
    {
      id: 'view.palette',
      title: 'Command palette',
      section: 'View',
      icon: 'command',
      shortcut: 'Mod+K',
      run: () => openPalette('all'),
    },
    {
      id: 'view.search',
      title: 'Search your library',
      section: 'View',
      icon: 'search',
      shortcut: 'Mod+Shift+F',
      run: () => openPalette('search'),
    },
    {
      id: 'view.rail',
      title: 'Toggle sidebar',
      section: 'View',
      icon: 'panel-left',
      shortcut: 'Mod+\\',
      run: toggleRail,
    },
    {
      id: 'view.focus',
      title: 'Toggle focus mode',
      section: 'View',
      icon: 'focus',
      shortcut: 'Mod+Alt+F',
      when: () => shellStore.get().studio,
      run: () => {
        const f = !shellStore.get().focus;
        shellStore.set({ focus: f, railHidden: f });
      },
    },
    {
      id: 'view.theme',
      title: 'Switch theme (Light, Dark, System)',
      section: 'View',
      icon: 'sun',
      keywords: ['dark', 'night', 'light', 'appearance'],
      run: cycleTheme,
    },
    {
      id: 'view.sound',
      title: 'Mute or unmute sound',
      section: 'View',
      icon: 'volume',
      keywords: ['volume', 'audio', 'ambience', 'mute'],
      run: () => prefsStore.set({ soundMuted: !prefsStore.get().soundMuted }),
    },
    // Interface size. In the studios the same keys zoom the canvas, so the shortcuts apply elsewhere only; the menu
    // and Settings still change the interface size there.
    {
      id: 'view.zoomIn',
      title: 'Zoom in',
      section: 'View',
      icon: 'plus',
      shortcut: 'Mod+=',
      keywords: ['interface size', 'bigger', 'larger'],
      when: () => !shellStore.get().studio,
      run: () => prefsStore.set({ zoom: stepZoom(prefsStore.get().zoom, 1) }),
    },
    {
      id: 'view.zoomOut',
      title: 'Zoom out',
      section: 'View',
      icon: 'minus',
      shortcut: 'Mod+-',
      keywords: ['interface size', 'smaller'],
      when: () => !shellStore.get().studio,
      run: () => prefsStore.set({ zoom: stepZoom(prefsStore.get().zoom, -1) }),
    },
    {
      id: 'view.zoomReset',
      title: 'Actual size',
      section: 'View',
      icon: 'monitor',
      shortcut: 'Mod+0',
      keywords: ['interface size', 'zoom', 'reset', '100%'],
      when: () => !shellStore.get().studio,
      run: () => prefsStore.set({ zoom: stepZoom(prefsStore.get().zoom, 0) }),
    },
    {
      id: 'view.jobs',
      title: 'Show jobs',
      section: 'View',
      icon: 'clock',
      run: () => shellStore.set({ jobsOpen: true }),
    },
    {
      id: 'help.shortcuts',
      title: 'Keyboard shortcuts',
      section: 'Help',
      icon: 'help',
      shortcut: '?',
      run: () => shellStore.set({ shortcutsOpen: true }),
    },
    {
      id: 'engine.restart',
      title: 'Restart engine',
      section: 'Help',
      icon: 'refresh',
      when: () => Boolean(window.speculate),
      run: () => void restartEngine(),
    },
  ];
}

function useShellEffects() {
  const route = useRoute();
  const documentName = shellStore.use((s) => s.documentName);
  useEffect(() => {
    const offs = [
      bindPrefsToWindow(),
      bindGlobalShortcuts(),
      bindEditKeys(),
      bindSound(),
      bindTitleBarColors(),
    ];
    return () => offs.forEach((o) => o());
  }, []);
  // Launch: returning users go straight to the last route.
  useEffect(() => {
    if (booted) return;
    booted = true;
    const { firstRun, lastRoute } = prefsStore.get();
    if (shouldResume(route.path, firstRun, lastRoute)) navigate(lastRoute!);
  }, []);
  // Remember where the user was.
  useEffect(() => {
    const p = route.path;
    if (p === '/') return;
    // The first-run intro stays until the user imports something or dismisses it (not on any navigation).
    const patch: Partial<ReturnType<typeof prefsStore.get>> = {};
    if (!NO_RECORD.includes(p) && !p.startsWith('/print/')) {
      patch.lastRoute = p;
    }
    if (p.startsWith('/compose/')) patch.lastCompose = p;
    if (Object.keys(patch).length > 0) prefsStore.set(patch);
    rememberSpaceRoute(p, route.query);
  }, [route.path, route.query]);
  useEffect(() => {
    const title = windowTitle(documentName, spaceFor(route.path));
    document.title = title;
    window.speculate?.setTitle(title);
  }, [documentName, route.path]);
}

/** True below `px` CSS pixels wide: the rail collapses to icons on its own (small windows, large interface sizes). */
export function useNarrow(px: number): boolean {
  const query = `(max-width: ${px - 1}px)`;
  const [narrow, setNarrow] = useState(() => window.matchMedia?.(query)?.matches ?? false);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq?.addEventListener) return;
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return narrow;
}

/** The app frame: rail, banner, overlays. Wrap the routed screen in it. */
export function Shell({ children }: { children: ReactNode }) {
  useShellEffects();
  useJobToasts();
  const route = useRoute();
  const goToSpace = useSpaceNavigation();
  useCommands(shellCommands((item) => void goToSpace(item, route.path)));
  const collapsedPref = usePrefs((p) => p.railCollapsed);
  const narrow = useNarrow(NARROW_PX);
  const collapsed = collapsedPref || narrow;
  const overlay = shellStore.use((s) => s.railOverlay) && narrow;
  const studio = shellStore.use((s) => s.studio);
  const railHidden = shellStore.use((s) => s.railHidden);
  const focus = shellStore.use((s) => s.focus);
  const engine = useEngineStatus();
  const queryClient = useQueryClient();
  // Screens that asked for data before the engine was up retry on their own; this also clears any that gave up (F10).
  const engineReady = engine?.ready ?? false;
  useEffect(() => {
    if (engineReady)
      void queryClient.refetchQueries({ predicate: (q) => q.state.status === 'error' });
  }, [engineReady, queryClient]);
  const hideRail = studio && railHidden;
  // The overlay closes when the user goes somewhere, presses Escape, or the window is no longer narrow.
  useEffect(() => {
    shellStore.set({ railOverlay: false });
  }, [route.path]);
  useEffect(() => {
    if (!narrow) shellStore.set({ railOverlay: false });
  }, [narrow]);
  useEffect(() => {
    if (!overlay) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) shellStore.set({ railOverlay: false });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [overlay]);
  const railWidth = hideRail
    ? focus
      ? 0
      : REVEAL_STRIP_PX
    : collapsed
      ? RAIL_COLLAPSED_PX
      : RAIL_EXPANDED_PX;
  return (
    <ActiveProjectProvider>
      <div
        className="sp-shell"
        data-testid="shell"
        data-studio={studio || undefined}
        style={{ '--sp-rail-w': `${railWidth}px` } as CSSProperties}
      >
        <TitleBar />
        <EngineBanner status={engine} />
        <div className="sp-shell__row">
          {hideRail ? null : (
            <div
              className="sp-shell__railslot"
              data-overlay={overlay || undefined}
              style={{ width: railWidth }}
            >
              <Rail collapsed={collapsed && !overlay} overlay={overlay} onToggle={toggleRail} />
            </div>
          )}
          {overlay ? (
            <div
              className="sp-shell__scrim"
              data-testid="rail-scrim"
              aria-hidden="true"
              onClick={() => shellStore.set({ railOverlay: false })}
            />
          ) : null}
          {hideRail && !focus ? (
            // A thin strip in the sidebar's place, its button where the sidebar's own toggle was, so it covers nothing
            <div className="sp-shell__revealstrip">
              <IconButton
                icon="panel-right"
                label="Show sidebar"
                shortcut="Mod+\"
                size="lg"
                className="sp-shell__reveal"
                onClick={toggleRail}
              />
            </div>
          ) : null}
          <main className="sp-shell__main" id="main">
            {route.path === '/search' ? <SearchPage /> : children}
          </main>
        </div>
        <div className="sp-sr-only">
          <EngineStatusBadge />
        </div>
        <CommandPalette />
        <ShortcutSheet />
        <JobsSheet />
        <DropOverlay />
        <Toaster />
      </div>
    </ActiveProjectProvider>
  );
}
