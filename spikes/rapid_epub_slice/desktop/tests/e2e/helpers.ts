import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface Launched {
  app: ElectronApplication;
  page: Page;
  userData: string;
  logDir: string;
}

export function tmp(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/**
 * Launches the built app hidden (SPECULATE_HIDDEN=1: no window is ever shown) with its own userData and log folder.
 * Mock mode by default; pass `{ SPECULATE_MOCK: '', SPECULATE_ENGINE_URL: url }` for a real engine.
 */
export async function launch(
  env: Record<string, string> = {},
  dirs: { userData?: string; logDir?: string } = {},
): Promise<Launched> {
  const userData = dirs.userData ?? tmp('speculate-e2e-user-');
  const logDir = dirs.logDir ?? tmp('speculate-e2e-logs-');
  const base: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) base[k] = v;
  delete base.VITE_DEV_SERVER_URL;
  delete base.SPECULATE_ENGINE_URL;
  const app = await electron.launch({
    args: [process.cwd()],
    env: {
      ...base,
      SPECULATE_HIDDEN: '1',
      SPECULATE_MOCK: '1',
      SPECULATE_USER_DATA: userData,
      SPECULATE_LOG_DIR: logDir,
      ...env,
    },
  });
  const page = await app.firstWindow();
  await page.waitForSelector('[data-testid="shell"]');
  return { app, page, userData, logDir };
}

export async function apiFetch(
  page: Page,
  url: string,
  init?: { method?: string; body?: unknown },
) {
  return page.evaluate(
    async ({ url, init }) => {
      try {
        const res = await fetch(url, {
          method: init?.method ?? 'GET',
          headers: init?.body ? { 'content-type': 'application/json' } : undefined,
          body: init?.body ? JSON.stringify(init.body) : undefined,
        });
        const text = await res.text();
        let json: unknown = null;
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
        return { status: res.status, json, text };
      } catch (error) {
        return { status: -1, json: null, text: String(error) };
      }
    },
    { url, init },
  );
}
