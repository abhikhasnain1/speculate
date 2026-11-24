import { TITLE_BAR_HEIGHT } from '../lib/platform';
import type { TitleBarColors } from '../lib/platform';

/** The title bar's own colours, read from the theme tokens, so the system's window controls match it. */
export function readTitleBarColors(root: HTMLElement = document.documentElement): TitleBarColors {
  const css = getComputedStyle(root);
  const token = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return { color: token('--sheet', '#ffffff'), symbolColor: token('--ink', '#1c1a17') };
}

/** Keep the native window controls in step with the theme. Returns a cleanup. No-op outside Electron. */
export function bindTitleBarColors(): () => void {
  const send = () => window.speculate?.setTitleBarColors?.(readTitleBarColors());
  send();
  const observer = new MutationObserver(send);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}

/** The title bar's height: the system's own value when the window controls overlay the page, else a fixed one. */
export const TITLE_BAR_HEIGHT_CSS = `env(titlebar-area-height, ${TITLE_BAR_HEIGHT}px)`;
