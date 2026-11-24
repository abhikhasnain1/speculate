// Window bounds persisted per display, clamped so the window can never be restored off-screen.
import fs from 'node:fs';
import path from 'node:path';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DisplayInfo {
  id: number;
  bounds: Rect;
  workArea: Rect;
  scaleFactor: number;
}

export interface SavedWindow extends Rect {
  maximized: boolean;
  displayId: number;
  /** Size and scale of the display the window was on: identifies it if ids change between sessions. */
  displaySignature: string;
}

export interface WindowStateFile {
  version: 1;
  last?: string;
  windows: Record<string, SavedWindow>;
}

export const DEFAULT_SIZE = { width: 1280, height: 800 };
export const MIN_SIZE = { width: 960, height: 600 };
const MIN_VISIBLE = { width: 160, height: 80 };

export function displaySignature(d: DisplayInfo): string {
  return `${d.bounds.width}x${d.bounds.height}@${d.scaleFactor}`;
}

function intersection(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const r = Math.min(a.x + a.width, b.x + b.width);
  const bt = Math.min(a.y + a.height, b.y + b.height);
  return r > x && bt > y ? { x, y, width: r - x, height: bt - y } : null;
}

/** Fits bounds inside an area: shrinks if larger, then moves it inside. */
export function clampToArea(rect: Rect, area: Rect): Rect {
  const width = Math.min(Math.max(rect.width, Math.min(MIN_SIZE.width, area.width)), area.width);
  const height = Math.min(
    Math.max(rect.height, Math.min(MIN_SIZE.height, area.height)),
    area.height,
  );
  const x = Math.min(Math.max(rect.x, area.x), area.x + area.width - width);
  const y = Math.min(Math.max(rect.y, area.y), area.y + area.height - height);
  return { x, y, width, height };
}

function centered(size: { width: number; height: number }, area: Rect): Rect {
  const width = Math.min(size.width, area.width);
  const height = Math.min(size.height, area.height);
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height,
  };
}

export interface ResolvedBounds extends Rect {
  maximized: boolean;
}

/**
 * Chooses the bounds to open with. Uses the saved window when its display (matched by id, then by
 * signature) still exists, clamps it into that display's work area, and otherwise centres a default
 * window on the primary display.
 */
export function resolveWindowBounds(
  state: WindowStateFile | null,
  displays: readonly DisplayInfo[],
  primary: DisplayInfo,
): ResolvedBounds {
  const fallback = { ...centered(DEFAULT_SIZE, primary.workArea), maximized: false };
  const saved = state?.last ? state.windows[state.last] : undefined;
  if (!saved) return fallback;
  const display =
    displays.find(
      (d) => d.id === saved.displayId && displaySignature(d) === saved.displaySignature,
    ) ??
    displays.find((d) => displaySignature(d) === saved.displaySignature) ??
    null;
  if (!display) {
    // The display is gone: keep the size, move to the primary display.
    return {
      ...centered({ width: saved.width, height: saved.height }, primary.workArea),
      maximized: saved.maximized,
    };
  }
  const clamped = clampToArea(saved, display.workArea);
  const visible = intersection(clamped, display.workArea);
  if (!visible || visible.width < MIN_VISIBLE.width || visible.height < MIN_VISIBLE.height)
    return fallback;
  return { ...clamped, maximized: saved.maximized };
}

export function readWindowState(file: string): WindowStateFile | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as WindowStateFile;
    if (parsed && parsed.version === 1 && parsed.windows && typeof parsed.windows === 'object')
      return parsed;
  } catch {
    /* missing or corrupt: start fresh */
  }
  return null;
}

export function recordWindowState(
  state: WindowStateFile | null,
  window: { bounds: Rect; maximized: boolean },
  displays: readonly DisplayInfo[],
): WindowStateFile {
  const centre = {
    x: window.bounds.x + window.bounds.width / 2,
    y: window.bounds.y + window.bounds.height / 2,
  };
  const containing =
    displays.find(
      (d) =>
        centre.x >= d.bounds.x &&
        centre.x < d.bounds.x + d.bounds.width &&
        centre.y >= d.bounds.y &&
        centre.y < d.bounds.y + d.bounds.height,
    ) ?? displays[0];
  if (!containing) return state ?? { version: 1, windows: {} };
  const signature = displaySignature(containing);
  const next: WindowStateFile = {
    version: 1,
    last: signature,
    windows: { ...(state?.windows ?? {}) },
  };
  const previous = next.windows[signature];
  next.windows[signature] = {
    // A maximised window reports its maximised bounds: keep the last normal bounds instead.
    ...(window.maximized && previous
      ? { x: previous.x, y: previous.y, width: previous.width, height: previous.height }
      : window.bounds),
    maximized: window.maximized,
    displayId: containing.id,
    displaySignature: signature,
  };
  return next;
}

export function writeWindowState(file: string, state: WindowStateFile): void {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  } catch {
    /* losing a window position is harmless */
  }
}
