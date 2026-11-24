// MSW in Node: used by the Electron main process in mock mode and by vitest.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setupServer } from 'msw/node';
import type { MockEngine, MockOptions } from './engine';
import { createMock } from './handlers';

/** Folder listing backed by the real file system, so folder imports behave as against the engine. */
export function fsListDir(
  folder: string,
  extensions: readonly string[] = ['txt', 'epub', 'pdf', 'docx', 'md', 'markdown'],
): { files: string[]; unsupported: string[] } | null {
  try {
    if (!fs.statSync(folder).isDirectory()) return null;
    const files: string[] = [];
    const unsupported: string[] = [];
    // Recursive, like the engine: subfolders are walked in name order.
    const walk = (dir: string) => {
      const entries = fs
        .readdirSync(dir, { withFileTypes: true })
        .sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries) {
        const full = `${dir.replace(/[\\/]+$/, '')}/${e.name}`;
        if (e.isDirectory()) walk(full);
        else if (e.isFile())
          (extensions.includes(path.extname(e.name).slice(1).toLowerCase())
            ? files
            : unsupported
          ).push(full);
      }
    };
    walk(folder);
    return { files, unsupported };
  } catch {
    return null;
  }
}

export function fsReadText(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

export function fsWriteExport(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
}

export function nodeMockOptions(extra: MockOptions = {}): MockOptions {
  return {
    listDir: fsListDir,
    readText: fsReadText,
    writeExport: fsWriteExport,
    exportDir: path.join(os.tmpdir(), 'speculate-mock-exports'),
    ...extra,
  };
}

let current: { engine: MockEngine; stop: () => void } | null = null;

/** Intercepts global fetch in this process with the mock engine. Returns the engine for inspection. */
export function startMockServer(options: MockOptions = {}): MockEngine {
  if (current) return current.engine;
  const { engine, handlers } = createMock(nodeMockOptions(options));
  const server = setupServer(...handlers);
  server.listen({ onUnhandledFrame: 'bypass' });
  current = { engine, stop: () => server.close() };
  return engine;
}

export function stopMockServer(): void {
  current?.stop();
  current = null;
}
