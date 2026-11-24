import { createStore } from './store';

/** Transient (non-persisted) shell state. Screens normally use `ScreenFrame`/`useFocusMode` rather than this. */
export interface ShellState {
  /** The mounted screen declared `studio`. */
  studio: boolean;
  /** Focus mode hides the rail and the header. Only meaningful in studio screens. */
  focus: boolean;
  /** Studio screens can hide the rail completely. */
  railHidden: boolean;
  /** What the screen is showing, e.g. a text title: used for the window title. */
  documentName: string | null;
  paletteOpen: boolean;
  paletteMode: 'all' | 'search';
  shortcutsOpen: boolean;
  jobsOpen: boolean;
  /** Narrow windows: the sidebar is open as an overlay on top of the content. */
  railOverlay: boolean;
}

export const shellStore = createStore<ShellState>({
  studio: false,
  focus: false,
  railHidden: false,
  documentName: null,
  paletteOpen: false,
  paletteMode: 'all',
  shortcutsOpen: false,
  jobsOpen: false,
  railOverlay: false,
});

export function openPalette(mode: 'all' | 'search' = 'all'): void {
  shellStore.set({ paletteOpen: true, paletteMode: mode });
}
