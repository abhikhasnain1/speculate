/* eslint-disable @typescript-eslint/no-explicit-any */
// Real-engine journeys for zine export: the print route is rendered by the hidden PrintService window, imposed by the
// real engine (/impose), and the resulting PDFs are inspected with pypdfium2 and pypdf (pdf_tools.py).
import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { startFakeEngine } from '../../../scripts/engine-harness.mjs';
import { apiFetch, launch } from '../helpers';
import { compareImages, pdfCoverage, pdfGrey, pdfInfo, pdfRaster, pdfWords } from './pdf';
import { SHOTS } from './harness';
import { MINI8_CELLS } from '../../../src/features/zines/impose';

function crc32(buf: Buffer): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
/** A dark-ish radial gradient PNG, so ink separations have plenty of density. */
function makePng(file: string, w = 160, h = 160): void {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const d = Math.hypot(x / w - 0.5, y / h - 0.5);
      const v = Math.round(40 + d * 260);
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = Math.min(255, v + 20);
      raw[o + 1] = Math.min(255, v);
      raw[o + 2] = Math.min(255, v + 40);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(file, png);
}

type J = Record<string, any>;
const bridge = 'speculate-api://engine';

const textFrame = (id: string, box: J, text: string, extra: J = {}): J => ({
  id,
  type: 'text',
  box,
  rotation: 0,
  z: 0,
  locked: false,
  hidden: false,
  opacity: 1,
  name: 'Text',
  group: null,
  delta: { text, runs: [] },
  fit: 'fixed',
  size: 10,
  min_size: null,
  max_size: null,
  valign: 'middle',
  padding: 0,
  columns: 1,
  fill: null,
  stroke: null,
  stroke_w: 0,
  radius: 0,
  block: { align: 'center', font: 'sans' },
  overflow: false,
  effects: {},
  ...extra,
});
const imageFrame = (id: string, box: J, asset: string, extra: J = {}): J => ({
  id,
  type: 'image',
  box,
  rotation: 0,
  z: 1,
  locked: false,
  hidden: false,
  opacity: 1,
  name: 'Image',
  group: null,
  asset_id: asset,
  fit: 'cover',
  crop: null,
  focal: { x: 0.5, y: 0.5 },
  radius: 0,
  stroke: null,
  stroke_w: 0,
  filter: 'none',
  ...extra,
});
const page = (id: string, frames: J[]): J => ({
  id,
  origin: null,
  background: { color: null, asset_id: null, fit: 'cover' },
  frames,
  guides: { x: [], y: [] },
});

test('real engine: booklet sheet, reader PDF, printed-vs-screen and riso separations', async () => {
  test.setTimeout(420_000);
  const engine = await startFakeEngine();
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'zine-export-'));
  const png = path.join(work, 'gradient.png');
  makePng(png);
  fs.mkdirSync(SHOTS, { recursive: true });
  const { app, page: win } = await launch({
    SPECULATE_MOCK: '',
    SPECULATE_ENGINE_URL: engine.url,
    SPECULATE_PRINT_DIR: path.join(engine.work, 'data', 'v2', 'inbox'),
  });
  const call = async (method: string, route: string, body?: unknown) =>
    apiFetch(win, `${bridge}${route}`, { method, body });
  try {
    await expect(win.getByTestId('engine-status')).toHaveAttribute('data-phase', 'running');
    const print = (id: string, req: J) =>
      win.evaluate(([id, req]) => (window as any).speculate.printZine(id, req), [
        id,
        req,
      ] as const) as Promise<J>;

    // ------------------------------------------------------------------------------ a booklet, imposed on A4
    const created = await call('POST', '/v2/zines', {
      title: 'Booklet',
      format: 'mini8',
      page_size: 'A4',
      version: 2,
    });
    expect(created.status).toBe(201);
    const booklet = (created.json as J).zine;
    const pages = Array.from({ length: 8 }, (_, i) =>
      page(`pg${i + 1}`, [
        textFrame(`t${i + 1}`, { x: 0.1, y: 0.35, w: 0.8, h: 0.3 }, `P${i + 1}`, { size: 22 }),
      ]),
    );
    const saved = await call('PATCH', `/v2/zines/${booklet.id}`, {
      expected_revision: booklet.revision,
      pages,
    });
    expect(saved.status).toBe(200);

    const sheet = path.join(work, 'booklet.pdf');
    const res = await print(booklet.id, {
      kind: 'imposed',
      paper: 'A4',
      outputPath: sheet,
      overwrite: true,
    });
    expect(res, JSON.stringify(res)).toMatchObject({
      ok: true,
      sheets: 1,
      outputPages: 1,
      pages: 8,
    });
    expect(pdfInfo(sheet)).toMatchObject({ pages: 1 });
    const [sw, sh] = pdfInfo(sheet).sizes_mm[0]!;
    expect(sw).toBeCloseTo(297, 0);
    expect(sh).toBeCloseTo(210, 0);
    // every page sits in the panel the fold needs, upright for its rotation
    const words = pdfWords(sheet, 0);
    const margin = Math.min(16, Math.max(9, 0.05 * 210));
    const pw = (297 - 2 * margin) / 4;
    const ph = (210 - 2 * margin) / 2;
    for (const [n, [row, col]] of Object.entries(MINI8_CELLS)) {
      const x0 = margin + col * pw;
      const y0 = margin + row * ph;
      const hit = words.find(
        (w) =>
          [`P${n}`, `${n}P`].includes(w[4]) &&
          (w[0] + w[2]) / 2 > x0 &&
          (w[0] + w[2]) / 2 < x0 + pw &&
          (w[1] + w[3]) / 2 > y0 &&
          (w[1] + w[3]) / 2 < y0 + ph,
      );
      expect(hit, `page ${n} in its panel`).toBeTruthy();
    }
    expect(words.some((w) => /CUT/.test(w[4]))).toBe(true); // the instruction strip

    // ------------------------------------------------------------------------------ a reader PDF
    const rd = (
      await call('POST', '/v2/zines', {
        title: 'Reader',
        format: 'reader',
        page_size: 'A6',
        version: 2,
      })
    ).json as J;
    const up = (await call('POST', `/v2/zines/${rd.zine.id}/assets`, { path: png })).json as J;
    const sha = up.asset.sha256 as string;
    const readerPages = [
      page('r1', [
        textFrame('rt1', { x: 0.08, y: 0.06, w: 0.84, h: 0.14 }, 'Printed and on screen', {
          size: 7,
          fit: 'auto',
          block: { align: 'left', font: 'serif', color: '#1c1a17' },
        }),
        imageFrame('ri1', { x: 0.08, y: 0.25, w: 0.84, h: 0.4 }, sha),
      ]),
      page('r2', [textFrame('rt2', { x: 0.1, y: 0.4, w: 0.8, h: 0.2 }, 'Second', { size: 9 })]),
      page('r3', []),
    ];
    expect(
      (
        await call('PATCH', `/v2/zines/${rd.zine.id}`, {
          expected_revision: rd.zine.revision,
          pages: readerPages,
        })
      ).status,
    ).toBe(200);
    const readerPdf = path.join(work, 'reader.pdf');
    const rres = await print(rd.zine.id, {
      kind: 'reader',
      outputPath: readerPdf,
      overwrite: true,
    });
    expect(rres, JSON.stringify(rres)).toMatchObject({ ok: true, pages: 3 });
    const info = pdfInfo(readerPdf);
    expect(info.pages).toBe(3);
    expect(info.sizes_mm[0]![0]).toBeCloseTo(105, 0);
    expect(info.sizes_mm[0]![1]).toBeCloseTo(148, 0);

    // printed vs screen: rasterise the PDF page and compare it with a screenshot of the same page
    const printed = path.join(work, 'printed.png');
    pdfRaster(readerPdf, 0, 96, printed);
    await win.evaluate((id) => (window.location.hash = `#/print/zine/${id}?scale=1`), rd.zine.id);
    await expect
      .poll(() => win.evaluate(() => (window as any).__speculatePrint?.ready === true), {
        timeout: 60_000,
      })
      .toBe(true);
    const shot = path.join(work, 'screen.png');
    await win.locator('.print-page[data-print-page="1"]').screenshot({ path: shot });
    const diff = compareImages(printed, shot);
    expect(diff.mean, JSON.stringify(diff)).toBeLessThan(8);
    expect(diff.strong, JSON.stringify(diff)).toBeLessThan(0.04);
    fs.copyFileSync(printed, path.join(SHOTS, 'printed-vs-screen-printed.png'));
    fs.copyFileSync(shot, path.join(SHOTS, 'printed-vs-screen-screen.png'));

    // ------------------------------------------------------------------------------ riso separations
    const rz = (
      await call('POST', '/v2/zines', {
        title: 'Riso',
        format: 'mini8',
        page_size: 'A4',
        version: 2,
      })
    ).json as J;
    const up2 = (await call('POST', `/v2/zines/${rz.zine.id}/assets`, { path: png })).json as J;
    const frames8 = [
      textFrame('st', { x: 0.1, y: 0.05, w: 0.8, h: 0.2 }, 'INK ONE', {
        size: 14,
        block: { align: 'center', font: 'sans', color: { ink: 'fluorescent_pink', tint: 100 } },
      }),
      imageFrame('si', { x: 0.1, y: 0.5, w: 0.8, h: 0.4 }, up2.asset.sha256, {
        filter: 'riso:blue',
      }),
    ];
    const rpages = Array.from({ length: 8 }, (_, i) => page(`q${i}`, i === 7 ? frames8 : []));
    const on = await call('PATCH', `/v2/zines/${rz.zine.id}`, {
      expected_revision: rz.zine.revision,
      pages: rpages,
      riso: { enabled: true, inks: ['fluorescent_pink', 'blue'] },
    });
    expect(on.status, JSON.stringify(on.json)).toBe(200);
    const plates = path.join(work, 'plates.pdf');
    const sres = await print(rz.zine.id, {
      kind: 'separations',
      paper: 'A4',
      outputPath: plates,
      overwrite: true,
      marks: true,
      halftone: true,
      inks: ['fluorescent_pink', 'blue'],
    });
    expect(sres, JSON.stringify(sres)).toMatchObject({ ok: true, sheets: 1, outputPages: 2 }); // two pages per sheet: one plate per ink
    expect(pdfInfo(plates).pages).toBe(2);
    for (const p of [0, 1])
      expect(pdfGrey(plates, p).spread, `plate ${p} is greyscale`).toBeLessThanOrEqual(1);
    // page 8 sits at row 1, column 2 of the sheet
    const [r8, c8] = MINI8_CELLS[8]!;
    const px0 = margin + c8 * pw;
    const py0 = margin + r8 * ph;
    const textRegion = { x: px0 + 0.1 * pw, y: py0 + 0.05 * ph, w: 0.8 * pw, h: 0.2 * ph };
    const imageRegion = { x: px0 + 0.1 * pw, y: py0 + 0.5 * ph, w: 0.8 * pw, h: 0.4 * ph };
    const pinkText = pdfCoverage(plates, 0, textRegion).dark;
    const pinkImage = pdfCoverage(plates, 0, imageRegion).dark;
    const blueText = pdfCoverage(plates, 1, textRegion).dark;
    const blueImage = pdfCoverage(plates, 1, imageRegion).dark;
    expect(pinkText, 'the text prints in pink only').toBeGreaterThan(0.01);
    expect(pinkImage, 'the pink plate has no picture').toBeLessThan(0.005);
    expect(blueImage, 'the picture prints in blue only').toBeGreaterThan(0.08);
    expect(blueText, 'the blue plate has no text').toBeLessThan(0.005);
    // one file per ink, too
    const dir = path.join(work, 'per-ink');
    fs.mkdirSync(dir);
    const pres = await print(rz.zine.id, {
      kind: 'separations',
      paper: 'A4',
      outputDir: dir,
      perInk: true,
      overwrite: true,
      marks: true,
      inks: ['fluorescent_pink', 'blue'],
    });
    expect(pres, JSON.stringify(pres)).toMatchObject({ ok: true });
    expect((pres.paths as string[]).length).toBe(2);
    expect(fs.readdirSync(dir).filter((f) => f.endsWith('.pdf'))).toHaveLength(2);

    // refusals travel back as messages, not crashes
    const bad = await print(rz.zine.id, {
      kind: 'imposed',
      paper: 'A4',
      outputPath: plates,
      overwrite: false,
    });
    expect(bad.ok).toBe(false);
    const noRiso = await print(booklet.id, {
      kind: 'separations',
      paper: 'A4',
      outputPath: path.join(work, 'x.pdf'),
    });
    expect(noRiso).toMatchObject({ ok: false, code: 'riso_not_enabled' });
  } finally {
    await app.close();
    engine.stop();
  }
});

test('real engine: Reader PDF of a booklet zine is one page per zine page, in order (F71)', async () => {
  test.setTimeout(240_000);
  const engine = await startFakeEngine();
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'zine-reader-'));
  const { app, page: win } = await launch({
    SPECULATE_MOCK: '',
    SPECULATE_ENGINE_URL: engine.url,
    SPECULATE_PRINT_DIR: path.join(engine.work, 'data', 'v2', 'inbox'),
  });
  const call = async (method: string, route: string, body?: unknown) =>
    apiFetch(win, `${bridge}${route}`, { method, body });
  try {
    await expect(win.getByTestId('engine-status')).toHaveAttribute('data-phase', 'running');
    const created = await call('POST', '/v2/zines', {
      title: 'Reader of a booklet',
      format: 'mini8',
      page_size: 'A4',
      version: 2,
    });
    const z = (created.json as J).zine;
    await call('PATCH', `/v2/zines/${z.id}`, {
      expected_revision: z.revision,
      pages: Array.from({ length: 8 }, (_, i) =>
        page(`pg${i + 1}`, [
          textFrame(`t${i + 1}`, { x: 0.1, y: 0.35, w: 0.8, h: 0.3 }, `P${i + 1}`, { size: 22 }),
        ]),
      ),
    });
    const out = path.join(work, 'reader.pdf');
    const res = (await win.evaluate(
      ([id, outputPath]) =>
        (window as any).speculate.printZine(id, { kind: 'reader', outputPath, overwrite: true }),
      [z.id, out] as const,
    )) as J;
    expect(res, JSON.stringify(res)).toMatchObject({
      ok: true,
      sheets: 0,
      outputPages: 8,
      pages: 8,
    });
    const info = pdfInfo(out);
    expect(info.pages).toBe(8);
    // every page is the finished size (not the folded sheet), and they read 1..8
    for (const [w, h] of info.sizes_mm) {
      expect(w).toBeCloseTo(z.finished_size_mm.w_mm, 0);
      expect(h).toBeCloseTo(z.finished_size_mm.h_mm, 0);
    }
    for (let i = 0; i < 8; i++)
      expect(pdfWords(out, i).some((w) => w[4] === `P${i + 1}`)).toBe(true);
    const listed = (await call('GET', `/v2/zines/${z.id}/exports`)).json as J;
    expect(listed.exports[0].kind).toBe('reader');
  } finally {
    await app.close();
    engine.stop();
  }
});
