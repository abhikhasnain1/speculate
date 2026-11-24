// PrintService (S7). A hidden BrowserWindow loads the print route (#/print/zine/:id), waits for fonts, pictures and the
// text-fit pass, and `printToPDF` writes one PDF page per zine page at the finished size (CSS @page, no margins). The
// page PDF is written inside the engine's run directory (or <data root>/inbox) and POST /v2/zines/:id/impose lays it out
// on the sheet (booklets), validates and stamps it (reader), or imposes one greyscale plate per ink (riso separations).
import { app, BrowserWindow } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { APP_ORIGIN } from '../src/lib/platform';
import type { PrintZineOptions, PrintZineResult } from '../src/lib/platform';
import type { PrintRequest, PrintResult, PrintSignal } from '../src/print/types';
import type { EngineSupervisor } from './engine-supervisor';
import type { Logger } from './logger';
import { SECURE_WEB_PREFERENCES } from './security';

export interface PrintContext {
  supervisor: EngineSupervisor;
  log: Logger;
  /** Where the app's own pages are served from in development (VITE_DEV_SERVER_URL), when running unpackaged. */
  devUrl?: string;
  /** Workspace folder the engine was started with, when known (the engine's <data root>/inbox lives under it). */
  dataRoot?: string;
}

export interface PrintService {
  printZine(zineId: string, options: PrintZineOptions): Promise<PrintZineResult>;
  /** Called once by the IPC registration (electron/ipc/print.ts) with what the service needs from the main process. */
  attach?(ctx: PrintContext): void;
}

const READY_TIMEOUT_MS = 120_000;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

function fail(code: string, message: string): PrintResult {
  return { ok: false, code, message };
}

interface EngineReply {
  status: number;
  json: Record<string, unknown>;
}

/** Counts pages in a Chromium PDF (the /Count of the page tree). */
export function countPdfPages(buf: Buffer): number {
  const text = buf.toString('latin1');
  let best = 0;
  for (const m of text.matchAll(/\/Type\s*\/Pages[^>]*?\/Count\s+(\d+)/g))
    best = Math.max(best, Number(m[1]));
  if (best === 0)
    for (const m of text.matchAll(/\/Count\s+(\d+)/g)) best = Math.max(best, Number(m[1]));
  if (best === 0) best = (text.match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;
  return best;
}

export function createPrintService(): PrintService {
  let ctx: PrintContext | null = null;

  const engine = async (method: string, route: string, body?: unknown): Promise<EngineReply> => {
    const c = ctx;
    if (!c) throw new Error('The print service is not attached.');
    const ep = c.supervisor.endpoint();
    const mock = c.supervisor.status().mode === 'mock';
    if (!ep && !mock) throw new Error('The engine is not ready.');
    const base = ep?.baseUrl ?? 'http://127.0.0.1:65500';
    const headers: Record<string, string> = { accept: 'application/json' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (ep?.token) headers.authorization = `Bearer ${ep.token}`;
    const res = await fetch(`${base.replace(/\/+$/, '')}${route}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    const parse = (): Record<string, unknown> => {
      try {
        return text ? (JSON.parse(text) as Record<string, unknown>) : {};
      } catch {
        return {};
      }
    };
    return { status: res.status, json: parse() };
  };

  /** Folders the engine accepts page PDFs from, best first. */
  const inputDirs = (): string[] => {
    const c = ctx;
    const out: string[] = [];
    if (process.env.SPECULATE_PRINT_DIR) out.push(process.env.SPECULATE_PRINT_DIR);
    const run = (c?.supervisor as unknown as { runDir?: string } | undefined)?.runDir;
    if (run) out.push(run);
    if (c?.dataRoot) {
      // The engine keeps its own folder under the workspace (see runtime_entry.py); the inbox is directly inside it.
      out.push(path.join(c.dataRoot, 'v2', 'inbox'), path.join(c.dataRoot, 'inbox'));
      out.push(
        path.join(path.dirname(c.dataRoot), `${path.basename(c.dataRoot)}-speculate-v2`, 'inbox'),
      );
    }
    if (c?.supervisor.status().mode === 'mock') out.push(path.join(os.tmpdir(), 'speculate-print'));
    return [...new Set(out)];
  };

  const pageUrl = (id: string, query: string): string => {
    const base =
      ctx?.devUrl && !app.isPackaged
        ? ctx.devUrl.replace(/\/+$/, '') + '/'
        : `${APP_ORIGIN}/index.html`;
    return `${base}#/print/zine/${encodeURIComponent(id)}?${query}`;
  };

  /** One print pass: load the route in a fresh hidden window, wait for readiness, return the PDF bytes. */
  const render = async (
    id: string,
    query: string,
  ): Promise<{ pdf: Buffer; signal: PrintSignal }> => {
    const win = new BrowserWindow({
      show: false,
      width: 1000,
      height: 1400,
      webPreferences: {
        ...SECURE_WEB_PREFERENCES,
        preload: path.join(__dirname, 'preload.cjs'),
        backgroundThrottling: false,
        offscreen: false,
      },
    });
    try {
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      await win.loadURL(pageUrl(id, query));
      const start = Date.now();
      let signal: PrintSignal | undefined;
      for (;;) {
        signal = (await win.webContents.executeJavaScript(
          'window.__speculatePrint ?? null',
        )) as PrintSignal | null as PrintSignal | undefined;
        if (signal?.error) throw new Error(signal.error);
        if (signal?.ready) break;
        if (Date.now() - start > READY_TIMEOUT_MS)
          throw new Error('The pages did not finish laying out in time.');
        await new Promise((r) => setTimeout(r, 120));
      }
      const pdf = await win.webContents.printToPDF({
        printBackground: true,
        preferCSSPageSize: true,
        margins: { top: 0, bottom: 0, left: 0, right: 0 },
        generateTaggedPDF: false,
      });
      return { pdf, signal };
    } finally {
      if (!win.isDestroyed()) win.destroy();
    }
  };

  const writePdf = (dirs: string[], name: string, bytes: Buffer): { dir: string; file: string } => {
    let lastError: unknown = null;
    for (const dir of dirs) {
      try {
        fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, name);
        fs.writeFileSync(file, bytes, { mode: 0o600 });
        return { dir, file };
      } catch (e) {
        lastError = e;
      }
    }
    throw new Error(
      `No folder the engine can read is available${lastError ? `: ${String((lastError as Error).message ?? lastError)}` : '.'}`,
    );
  };

  const printZine = async (zineId: string, options: PrintZineOptions): Promise<PrintResult> => {
    const c = ctx;
    if (!c) return fail('print_failed', 'The print service is not ready.');
    if (!ID.test(zineId)) return fail('print_failed', 'That is not a zine id.');
    const o = options as unknown as PrintRequest;
    if (!['reader', 'imposed', 'separations'].includes(o.kind))
      return fail('print_failed', 'Unknown export kind.');
    if (
      o.outputPath !== undefined &&
      (!path.isAbsolute(o.outputPath) || !/\.pdf$/i.test(o.outputPath))
    )
      return fail('print_failed', 'The destination must be a full path ending in .pdf.');
    if (o.outputDir !== undefined && !path.isAbsolute(o.outputDir))
      return fail('print_failed', 'The destination folder must be a full path.');
    const mock = c.supervisor.status().mode === 'mock';
    const keep = process.env.SPECULATE_KEEP_PRINT === '1';
    const temps: string[] = [];
    try {
      const z = await engine('GET', `/v2/zines/${zineId}`);
      if (z.status !== 200)
        return fail(
          'print_failed',
          String(
            (z.json.error as { message?: string } | undefined)?.message ??
              'The zine could not be read.',
          ),
        );
      const zine = z.json.zine as {
        format: string;
        pages?: unknown[];
        riso?: { enabled: boolean; inks: string[] };
        title: string;
      };
      const dirs = inputDirs();
      const tag = randomBytes(5).toString('hex');
      const sources: { ink?: string; file: string; dir: string }[] = [];
      let pageCount = 0;
      const passes: { ink?: string; query: string }[] =
        o.kind === 'separations'
          ? (zine.riso?.inks ?? []).map((ink) => ({
              ink,
              query: `scale=1&ink=${encodeURIComponent(ink)}&halftone=${o.halftone === false ? 0 : 1}`,
            }))
          : [{ query: 'scale=1' }];
      if (o.kind === 'separations' && !zine.riso?.enabled)
        return fail('riso_not_enabled', 'Turn on Print with Riso before exporting separations.');
      for (const p of passes) {
        c.log.info(`print: rendering ${zineId}${p.ink ? ` (${p.ink})` : ''}`);
        const { pdf, signal } = await render(zineId, p.query);
        const got = countPdfPages(pdf);
        pageCount = signal.pages;
        if (got !== signal.pages) {
          return fail(
            'print_failed',
            `The PDF has ${got} pages but the zine has ${signal.pages}. Nothing was exported.`,
          );
        }
        const w = writePdf(
          dirs,
          `speculate-pages-${zineId}-${tag}${p.ink ? `-${p.ink}` : ''}.pdf`,
          pdf,
        );
        temps.push(w.file);
        sources.push({ ink: p.ink, file: w.file, dir: w.dir });
      }
      const base: Record<string, unknown> = {};
      // A reader PDF is the pages as they are, even for a booklet zine: the engine must not impose them.
      if (o.kind === 'reader') base.format = 'reader';
      else if (o.kind === 'imposed') {
        base.paper = o.paper ?? 'A4';
        base.marks = o.marks !== false;
      } else if (o.kind === 'separations') {
        if (zine.format !== 'reader') base.paper = o.paper ?? 'A4';
        base.marks = o.marks !== false;
        base.per_ink_files = o.perInk === true;
      }
      if (o.overwrite) base.overwrite = true;
      if (o.perInk && o.kind === 'separations' && o.outputDir) base.output_dir = o.outputDir;
      else if (o.outputPath) base.output_path = o.outputPath;

      // Try each input folder in turn: the engine refuses paths outside its run directory (403), so a second folder may work.
      let reply: EngineReply | null = null;
      const tried = new Set<string>();
      const candidates = [
        ...new Set(sources.map((s) => s.dir)),
        ...dirs.filter((d) => !sources.some((s) => s.dir === d)),
      ];
      let current = sources;
      for (const dir of candidates) {
        if (tried.has(dir)) continue;
        tried.add(dir);
        if (current[0] && current[0].dir !== dir) {
          // re-write the PDFs into this folder
          const moved: typeof sources = [];
          try {
            for (const s of current) {
              const bytes = fs.readFileSync(s.file);
              const w = writePdf([dir], path.basename(s.file), bytes);
              temps.push(w.file);
              moved.push({ ink: s.ink, file: w.file, dir: w.dir });
            }
          } catch {
            continue;
          }
          current = moved;
        }
        const body: Record<string, unknown> = { ...base };
        if (o.kind === 'separations')
          body.separations = current.map((s) => ({ ink: s.ink, pages_pdf_path: s.file }));
        else body.pages_pdf_path = current[0]!.file;
        reply = await engine('POST', `/v2/zines/${zineId}/impose`, body);
        const code = (reply.json.error as { code?: string } | undefined)?.code;
        if (reply.status === 403 && code === 'pdf_path_outside_run_dir') continue;
        break;
      }
      if (!reply) return fail('print_failed', 'The engine could not read the rendered pages.');
      if (reply.status !== 201 && reply.status !== 200) {
        const err = reply.json.error as { code?: string; message?: string } | undefined;
        return fail(err?.code ?? 'print_failed', err?.message ?? 'The engine refused the export.');
      }
      const out = reply.json as {
        export: { path: string };
        exports: { path: string }[];
        pages: number;
        sheets: number;
        output_pages: number;
      };
      const paths = (out.exports?.length ? out.exports : [out.export]).map((e) => e.path);
      if (mock && o.outputPath) {
        // The mock engine cannot write files: leave the rendered pages where the user asked.
        fs.mkdirSync(path.dirname(o.outputPath), { recursive: true });
        fs.copyFileSync(current[0]!.file, o.outputPath);
      }
      if (keep) temps.length = 0;
      return {
        ok: true,
        path: paths[0] ?? o.outputPath ?? '',
        paths,
        pages: out.pages ?? pageCount,
        sheets: out.sheets ?? 0,
        outputPages: out.output_pages ?? pageCount,
        sourcePdfs: current.map((s) => s.file),
      };
    } catch (e) {
      c.log.error(`print failed: ${(e as Error).stack ?? String(e)}`);
      return fail('print_failed', (e as Error).message || 'The export failed.');
    } finally {
      if (!keep) for (const f of temps) fs.rmSync(f, { force: true });
    }
  };

  return {
    attach(next) {
      ctx = next;
    },
    printZine: (id, options) => printZine(id, options) as unknown as Promise<PrintZineResult>,
  };
}
