/// <reference types="vite/client" />
interface ImportMetaEnv {
  /** "1" runs the renderer against the MSW mock instead of an engine. */
  readonly VITE_SPECULATE_MOCK?: string;
}

/** Window Controls Overlay (Chromium): present when the system draws its window controls over the page. */
interface WindowControlsOverlay extends EventTarget {
  readonly visible: boolean;
}
interface Navigator {
  readonly windowControlsOverlay?: WindowControlsOverlay;
}
