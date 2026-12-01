import { applyMotion, applyTheme, watchSystemTheme } from '../ui';
import type { ThemePreference } from '../ui';
import { createStore } from './store';

export const ZOOM_STEPS = [0.9, 1, 1.1, 1.25, 1.5] as const;

export interface Prefs {
  theme: ThemePreference;
  /** Interface size factor passed to `webContents.setZoomFactor`. */
  zoom: number;
  reducedMotion: boolean;
  railCollapsed: boolean;
  /** Sound is off by default. */
  soundMuted: boolean;
  ambienceVolume: number;
  interactionVolume: number;
  activeProjectId: string | null;
  lastRoute: string | null;
  /** The last Compose path, so the rail's Compose item reopens it. */
  lastCompose: string | null;
  /** The last route inside each space (rail item id), so moving between spaces keeps the place. */
  spaceRoutes: Record<string, string>;
  /** True until the user first leaves Welcome. */
  firstRun: boolean;
  recentCommandIds: string[];
}

export const DEFAULT_PREFS: Prefs = {
  // Dark for a new install; a saved preference (every install that has run once) keeps its own
  theme: 'night',
  zoom: 1,
  reducedMotion: false,
  railCollapsed: false,
  soundMuted: true,
  ambienceVolume: 0.5,
  interactionVolume: 0.6,
  activeProjectId: null,
  lastRoute: null,
  lastCompose: null,
  spaceRoutes: {},
  firstRun: true,
  recentCommandIds: [],
};

const KEY = 'speculate.prefs.v1';

function read(): Prefs {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<Prefs>;
    return { ...DEFAULT_PREFS, ...parsed };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

function write(p: Prefs): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* storage unavailable: preferences last for the session only */
  }
}

/** Persisted user preferences. Read with `prefsStore.use(s => s.theme)`; write with `prefsStore.set({...})`. */
export const prefsStore = createStore<Prefs>(read(), write);

export function usePrefs<S>(selector: (p: Prefs) => S): S {
  return prefsStore.use(selector);
}

/** Pure helper for tests: the zoom step closest to `z`. */
export function nearestZoom(z: number): number {
  return ZOOM_STEPS.reduce((a, b) => (Math.abs(b - z) < Math.abs(a - z) ? b : a));
}

/** Apply the persisted preferences to the document and the Electron window. Returns a cleanup. */
export function bindPrefsToWindow(): () => void {
  let stopTheme = watchSystemTheme(prefsStore.get().theme);
  let lastTheme = prefsStore.get().theme;
  applyMotion(prefsStore.get().reducedMotion);
  window.speculate?.setZoomFactor(prefsStore.get().zoom);
  void window.speculate?.setThemeSource(
    lastTheme === 'night' ? 'dark' : (lastTheme as 'system' | 'light'),
  );
  let lastZoom = prefsStore.get().zoom;
  let lastMotion = prefsStore.get().reducedMotion;
  const unsub = prefsStore.subscribe(() => {
    const s = prefsStore.get();
    if (s.theme !== lastTheme) {
      lastTheme = s.theme;
      stopTheme();
      stopTheme = watchSystemTheme(s.theme);
      applyTheme(s.theme);
      void window.speculate?.setThemeSource(s.theme === 'night' ? 'dark' : s.theme);
    }
    if (s.zoom !== lastZoom) {
      lastZoom = s.zoom;
      window.speculate?.setZoomFactor(s.zoom);
    }
    if (s.reducedMotion !== lastMotion) {
      lastMotion = s.reducedMotion;
      applyMotion(s.reducedMotion);
    }
  });
  return () => {
    unsub();
    stopTheme();
  };
}

/** Pure: the next interface size one step up (`1`) or down (`-1`), staying inside the steps. `0` returns 100%. */
export function stepZoom(current: number, dir: -1 | 0 | 1): number {
  if (dir === 0) return 1;
  const i = ZOOM_STEPS.indexOf(nearestZoom(current) as (typeof ZOOM_STEPS)[number]);
  return ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, Math.max(0, i + dir))]!;
}

/** The order one click on the theme button (and the "Switch theme" command) steps through. */
export const THEME_CYCLE: readonly ThemePreference[] = ['light', 'night', 'system'];

export function nextTheme(cur: ThemePreference): ThemePreference {
  return THEME_CYCLE[(THEME_CYCLE.indexOf(cur) + 1) % THEME_CYCLE.length]!;
}
