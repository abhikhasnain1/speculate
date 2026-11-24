// Print IPC wiring (S7): hands the PrintService what it needs from the main process. The `print:zine` channel itself
// is registered with the other platform handlers in ./index.ts and calls `ctx.print.printZine`.
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { PlatformContext } from './index';

function workspaceFolder(): string | undefined {
  const fromEnv = process.env.WISP_DATA_DIR;
  if (fromEnv) return fromEnv;
  try {
    const prefs = JSON.parse(
      fs.readFileSync(path.join(app.getPath('userData'), 'launch-preferences.json'), 'utf8'),
    ) as { workspace_folder?: unknown };
    return typeof prefs.workspace_folder === 'string' && prefs.workspace_folder
      ? prefs.workspace_folder
      : undefined;
  } catch {
    return undefined;
  }
}

export function registerPrintIpc(ctx: PlatformContext): void {
  ctx.print.attach?.({
    supervisor: ctx.supervisor,
    log: ctx.mainLog,
    devUrl: !app.isPackaged ? process.env.VITE_DEV_SERVER_URL : undefined,
    dataRoot: workspaceFolder(),
  });
}
