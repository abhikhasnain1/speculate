// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createLogger, defaultLogsDir, sanitizeLogText, tailFile } from '../../../electron/logger';
import { createPrintService } from '../../../electron/print-service';
import {
  DEFAULT_SIZE,
  clampToArea,
  readWindowState,
  recordWindowState,
  resolveWindowBounds,
  writeWindowState,
  type DisplayInfo,
} from '../../../electron/window-state';
import { tempDir } from './helpers';

const display = (id: number, x: number, w: number, h: number, scale = 1): DisplayInfo => ({
  id,
  bounds: { x, y: 0, width: w, height: h },
  workArea: { x, y: 0, width: w, height: h - 40 },
  scaleFactor: scale,
});
const primary = display(1, 0, 1920, 1080);
const second = display(2, 1920, 2560, 1440);

describe('window state', () => {
  it('opens a centred default window when nothing was saved', () => {
    const b = resolveWindowBounds(null, [primary], primary);
    expect(b.width).toBe(DEFAULT_SIZE.width);
    expect(b.height).toBe(DEFAULT_SIZE.height);
    expect(b.x).toBe(Math.round((1920 - 1280) / 2));
    expect(b.maximized).toBe(false);
  });

  it('restores the saved bounds on the same display', () => {
    const saved = recordWindowState(
      null,
      { bounds: { x: 100, y: 80, width: 1100, height: 700 }, maximized: false },
      [primary, second],
    );
    expect(resolveWindowBounds(saved, [primary, second], primary)).toMatchObject({
      x: 100,
      y: 80,
      width: 1100,
      height: 700,
    });
  });

  it('restores a window that was on the second display', () => {
    const saved = recordWindowState(
      null,
      { bounds: { x: 2200, y: 100, width: 1200, height: 800 }, maximized: false },
      [primary, second],
    );
    expect(saved.windows[Object.keys(saved.windows)[0]!]!.displayId).toBe(2);
    expect(resolveWindowBounds(saved, [primary, second], primary).x).toBe(2200);
  });

  it('moves a window back to the primary display when its display was unplugged', () => {
    const saved = recordWindowState(
      null,
      { bounds: { x: 2200, y: 100, width: 1200, height: 800 }, maximized: false },
      [primary, second],
    );
    const b = resolveWindowBounds(saved, [primary], primary);
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(1920);
    expect(b.width).toBe(1200);
  });

  it('clamps an off-screen or oversized window into the work area', () => {
    const area = primary.workArea;
    const c = clampToArea({ x: 5000, y: -300, width: 4000, height: 3000 }, area);
    expect(c.width).toBeLessThanOrEqual(area.width);
    expect(c.height).toBeLessThanOrEqual(area.height);
    expect(c.x).toBeGreaterThanOrEqual(0);
    expect(c.y).toBeGreaterThanOrEqual(0);
    const saved = recordWindowState(
      null,
      { bounds: { x: 1900, y: 1060, width: 1200, height: 800 }, maximized: false },
      [primary],
    );
    const b = resolveWindowBounds(saved, [primary], primary);
    expect(b.x + b.width).toBeLessThanOrEqual(1920);
    expect(b.y + b.height).toBeLessThanOrEqual(1040);
  });

  it('keeps the normal bounds when saved while maximised', () => {
    const normal = recordWindowState(
      null,
      { bounds: { x: 50, y: 50, width: 1000, height: 700 }, maximized: false },
      [primary],
    );
    const max = recordWindowState(
      normal,
      { bounds: { x: 0, y: 0, width: 1920, height: 1040 }, maximized: true },
      [primary],
    );
    const b = resolveWindowBounds(max, [primary], primary);
    expect(b).toMatchObject({ x: 50, y: 50, width: 1000, height: 700, maximized: true });
  });

  it('round-trips through disk and ignores a corrupt file', () => {
    const file = path.join(tempDir(), 'window-state.json');
    const state = recordWindowState(
      null,
      { bounds: { x: 10, y: 10, width: 1000, height: 700 }, maximized: false },
      [primary],
    );
    writeWindowState(file, state);
    expect(readWindowState(file)).toEqual(state);
    fs.writeFileSync(file, '{not json');
    expect(readWindowState(file)).toBeNull();
    expect(readWindowState(path.join(tempDir(), 'missing.json'))).toBeNull();
  });
});

describe('logging', () => {
  it('writes lines and rotates by size, keeping a bounded number of files', () => {
    const dir = tempDir('speculate-logs-');
    const log = createLogger({ dir, name: 'main', maxBytes: 400, keep: 3 });
    for (let i = 0; i < 60; i++) log.info(`line ${i} ${'x'.repeat(30)}`);
    const files = fs.readdirSync(dir).sort();
    expect(files).toContain('main.log');
    expect(files).toContain('main.log.1');
    expect(files.filter((f) => f.startsWith('main.log')).length).toBeLessThanOrEqual(4);
    expect(files).not.toContain('main.log.5');
    for (const f of files) expect(fs.statSync(path.join(dir, f)).size).toBeLessThan(700);
    expect(fs.readFileSync(path.join(dir, 'main.log'), 'utf8')).toContain('line 59');
    expect(tailFile(path.join(dir, 'main.log'), 2).split('\n')).toHaveLength(2);
  });

  it('forged line breaks and control characters cannot split a log line', () => {
    const dir = tempDir('speculate-logs-');
    const log = createLogger({ dir, name: 'renderer' });
    log.log('error', 'first\n2030-01-01T00:00:00Z INFO [main] forged\r\nline', 'renderer');
    const text = fs.readFileSync(path.join(dir, 'renderer.log'), 'utf8');
    expect(text.trim().split('\n')).toHaveLength(1);
    expect(text).toContain('ERROR [renderer] first');
    expect(sanitizeLogText('a'.repeat(5000)).length).toBeLessThan(4100);
  });

  it('defaults to %LOCALAPPDATA%\\Speculate\\logs, with an override for tests', () => {
    expect(defaultLogsDir({ LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' }, 'C:\\fallback')).toBe(
      path.join('C:\\Users\\a\\AppData\\Local', 'Speculate', 'logs'),
    );
    expect(defaultLogsDir({}, '/data')).toBe(path.join('/data', 'Speculate', 'logs'));
    expect(defaultLogsDir({ SPECULATE_LOG_DIR: 'X:\\logs' }, '/data')).toBe('X:\\logs');
  });

  it('never throws, even when the folder cannot be created', () => {
    const file = path.join(tempDir(), 'blocker');
    fs.writeFileSync(file, 'x');
    const log = createLogger({ dir: path.join(file, 'sub'), name: 'main' });
    expect(() => log.error('boom')).not.toThrow();
  });
});

describe('PrintService', () => {
  it('refuses cleanly until the IPC layer has attached it (S7)', async () => {
    const r = await createPrintService().printZine('zine_1', { kind: 'reader' });
    expect(r).toMatchObject({ ok: false, code: 'print_failed' });
  });
});
