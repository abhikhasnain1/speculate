import { expect, test } from '@playwright/test';
import { ICON_ALIGNMENT_ALLOWLIST } from './icon-allowlist';

const TOLERANCE_PX = 0.5;

interface Measurement {
  key: string;
  dx: number;
  dy: number;
  empty: boolean;
}

test('every icon is centred in every icon-button size (alpha bbox within 0.5px)', async ({
  page,
}) => {
  await page.goto('/#icons');
  await page.waitForSelector('[data-icon-test]');
  await page.evaluate(() => document.fonts.ready);
  const dsf = await page.evaluate(() => window.devicePixelRatio);
  const buttons = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-icon-test]')].map((el) => {
      const r = el.getBoundingClientRect();
      return {
        key: el.dataset.iconTest as string,
        x: r.x + window.scrollX,
        y: r.y + window.scrollY,
        w: r.width,
        h: r.height,
      };
    }),
  );
  const bounds = await page.evaluate(() => {
    const g = document.getElementById('icon-grid') as HTMLElement;
    return { w: Math.ceil(g.scrollWidth), h: Math.ceil(g.scrollHeight) };
  });
  const png = await page.screenshot({ omitBackground: true, fullPage: true });

  const measured = await page.evaluate(
    async ({ b64, list, scale, size }) => {
      const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
      const bmp = await createImageBitmap(blob);
      const canvas = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
      ctx.drawImage(bmp, 0, 0);
      const out: Array<{ key: string; dx: number; dy: number; empty: boolean }> = [];
      void size;
      for (const it of list) {
        const x0 = Math.round(it.x * scale);
        const y0 = Math.round(it.y * scale);
        const w = Math.round(it.w * scale);
        const h = Math.round(it.h * scale);
        const data = ctx.getImageData(x0, y0, w, h).data;
        let minX = w,
          minY = h,
          maxX = -1,
          maxY = -1;
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            if ((data[(y * w + x) * 4 + 3] as number) > 24) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }
        if (maxX < 0) {
          out.push({ key: it.key, dx: 0, dy: 0, empty: true });
          continue;
        }
        const cx = (minX + maxX + 1) / 2 / scale;
        const cy = (minY + maxY + 1) / 2 / scale;
        out.push({ key: it.key, dx: cx - it.w / 2, dy: cy - it.h / 2, empty: false });
      }
      return out;
    },
    { b64: png.toString('base64'), list: buttons, scale: dsf, size: bounds },
  );

  expect(measured.length).toBeGreaterThan(200);
  const worst = Math.max(
    ...(measured as Measurement[])
      .filter((m) => !m.key.startsWith('__control'))
      .map((m) => Math.max(Math.abs(m.dx), Math.abs(m.dy))),
  );
  test.info().annotations.push({ type: 'worst offset (px)', description: worst.toFixed(3) });
  const failures: string[] = [];
  const skipped: string[] = [];
  const control = (measured as Measurement[]).find((m) => m.key.startsWith('__control'));
  expect(control, 'control present').toBeTruthy();
  expect(
    Math.abs((control as Measurement).dx),
    'the measurement can see an off-centre icon',
  ).toBeGreaterThan(TOLERANCE_PX);
  for (const m of (measured as Measurement[]).filter((x) => !x.key.startsWith('__control'))) {
    const name = m.key.split('|')[0] as string;
    if (m.empty) {
      failures.push(`${m.key}: nothing rendered`);
      continue;
    }
    if (Math.abs(m.dx) > TOLERANCE_PX || Math.abs(m.dy) > TOLERANCE_PX) {
      if (ICON_ALIGNMENT_ALLOWLIST[name])
        skipped.push(`${m.key}: ${ICON_ALIGNMENT_ALLOWLIST[name]}`);
      else failures.push(`${m.key}: off-centre by (${m.dx.toFixed(2)}, ${m.dy.toFixed(2)}) px`);
    }
  }
  expect(failures, failures.join('\n')).toEqual([]);
  test.info().annotations.push({ type: 'allowlisted', description: String(skipped.length) });
});
