// Helpers for the standard-editing-keys specs: the built app (hidden, mock engine) and two ways to press a key.
//   `kb`  - Playwright's page.keyboard (the DevTools protocol).
//   `os`  - webContents.sendInputEvent from the main process, which goes through the same path as a key from the keyboard
//           (including the application menu's accelerators, which only see keys the page did not handle).
import type { ElectronApplication, Page } from '@playwright/test';

export type Press = (chord: string) => Promise<void>;

const NAMED: Record<string, string> = {
  Delete: 'Delete',
  Backspace: 'Backspace',
  Escape: 'Escape',
  Tab: 'Tab',
  End: 'End',
  Home: 'Home',
};

export function pressers(app: ElectronApplication, page: Page): { kb: Press; os: Press } {
  const settle = () => page.waitForTimeout(150);
  return {
    kb: async (chord) => {
      await page.keyboard.press(chord);
      await settle();
    },
    os: async (chord) => {
      const parts = chord.split('+');
      const key = parts.pop() as string;
      const modifiers = parts.map((p) => p.toLowerCase());
      const keyCode = NAMED[key] ?? (key.length === 1 ? key.toUpperCase() : key);
      await app.evaluate(
        ({ BrowserWindow }, { keyCode, modifiers }) => {
          const wc = BrowserWindow.getAllWindows()[0]!.webContents;
          wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers } as never);
          wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers } as never);
        },
        { keyCode, modifiers },
      );
      await settle();
    },
  };
}

/** Types plain text through the same path as `press` (for the `os` path: key, char and key-up events). */
export async function typeAs(
  mode: 'kb' | 'os',
  app: ElectronApplication,
  page: Page,
  text: string,
): Promise<void> {
  if (mode === 'kb') {
    await page.keyboard.type(text);
  } else {
    for (const ch of text) {
      await app.evaluate(({ BrowserWindow }, ch) => {
        const wc = BrowserWindow.getAllWindows()[0]!.webContents;
        wc.sendInputEvent({ type: 'keyDown', keyCode: ch.toUpperCase() } as never);
        wc.sendInputEvent({ type: 'char', keyCode: ch } as never);
        wc.sendInputEvent({ type: 'keyUp', keyCode: ch.toUpperCase() } as never);
      }, ch);
    }
  }
  await page.waitForTimeout(150);
}

export async function engine<T = Record<string, any>>( // eslint-disable-line @typescript-eslint/no-explicit-any
  page: Page,
  method: string,
  route: string,
  body?: unknown,
): Promise<{ status: number; json: T }> {
  return page.evaluate(
    async ({ method, route, body }) => {
      const r = await fetch(`speculate-api://engine${route}`, {
        method,
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: r.status, json: (await r.json()) as never };
    },
    { method, route, body },
  );
}

export const focusName = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const e = document.activeElement as HTMLElement | null;
    if (!e || e === document.body) return 'body';
    return `${e.tagName.toLowerCase()}:${e.getAttribute('aria-label') ?? e.textContent?.trim().slice(0, 20) ?? ''}`;
  });
