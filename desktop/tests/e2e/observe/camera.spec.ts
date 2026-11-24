import { expect, test, type Browser, type Page } from '@playwright/test';
import { has3d, launch, open, startDev, type DevServer } from './harness';
import { port } from '../../../scripts/test-env.mjs';

// The 3D camera in a real browser: unlimited turning, zooming toward the pointer to a million times, the neighbours
// traced at close range, and W/A/S/D flight.
let dev: DevServer;
let browser: Browser;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  dev = await startDev(port('observe'), true);
  browser = await launch();
});
test.afterAll(async () => {
  await browser?.close();
  dev?.stop();
});

const url = (hash: string) => `${dev.url}/#${hash}`;

async function start(size = { width: 1440, height: 900 }) {
  const o = await open(browser, url('/observe'), size);
  const id = await o.page.evaluate(async () => {
    const r = await fetch('/v2/databases');
    const j = (await r.json()) as { databases: { id: string; title: string }[] };
    return j.databases.find((d) => d.title === 'Weather and Water')!.id;
  });
  await o.page.goto(url(`/observe/${id}`));
  await o.page.getByTestId('query-input').waitFor();
  const input = o.page.getByTestId('query-input');
  await input.fill('rain');
  await input.press('Enter');
  await expect(o.page.getByTestId('passage-card').first()).toBeVisible();
  return o;
}

type Cam = Awaited<ReturnType<typeof cam>>;
const cam = (page: Page) =>
  page.getByTestId('map-3d').evaluate((el) => ({
    zoom: Number(el.getAttribute('data-zoom')),
    q: el.getAttribute('data-quat')!.split(',').map(Number) as [number, number, number, number],
    target: el.getAttribute('data-target')!.split(',').map(Number) as [number, number, number],
  }));

async function centreOf(page: Page, rank: number) {
  const b = (await page
    .locator(`[data-testid="rank-marker"][data-rank="${rank}"] circle`)
    .boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

async function alphaAt(page: Page, x: number, y: number): Promise<number> {
  return page.evaluate(
    ([px, py]) => {
      const c = document.querySelector<HTMLCanvasElement>('[data-testid="map-3d"] canvas')!;
      const r = c.getBoundingClientRect();
      const t = document.createElement('canvas');
      t.width = c.width;
      t.height = c.height;
      const ctx = t.getContext('2d')!;
      ctx.drawImage(c, 0, 0);
      let best = 0;
      const sx = Math.round(((px! - r.left) / r.width) * c.width);
      const sy = Math.round(((py! - r.top) / r.height) * c.height);
      const d = ctx.getImageData(Math.max(sx - 2, 0), Math.max(sy - 2, 0), 5, 5).data;
      for (let i = 3; i < d.length; i += 4) best = Math.max(best, d[i]!);
      return best;
    },
    [x, y],
  );
}

const hasGl = has3d;

test('3D map: dragging past the old limits keeps turning, and two full turns come back to the start', async () => {
  const { page, context, errors } = await start();
  if (!(await hasGl(page))) {
    await context.close();
    test.skip(true, 'no WebGL in this browser');
    return;
  }
  const map = page.getByTestId('map-3d');
  const box = (await map.boundingBox())!;
  const q0 = (await cam(page)).q;
  const x = box.x + box.width * 0.5;
  const y0 = box.y + box.height * 0.2;
  // 720 degrees of vertical drag (the old pitch stopped at 83 degrees): 10 drags of 72 degrees, 0.008 rad per px
  const px = (72 * Math.PI) / 180 / 0.008;
  const seen: number[] = [];
  for (let i = 0; i < 10; i++) {
    await page.mouse.move(x, y0);
    await page.mouse.down();
    await page.mouse.move(x, y0 + px, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(60);
    const q = (await cam(page)).q;
    seen.push(Math.abs(q.reduce((s, v, k) => s + v * q0[k]!, 0)));
  }
  // the turn is continuous and unbounded: the orientation keeps changing and, after 720 degrees, is the start again
  expect(Math.min(...seen)).toBeLessThan(0.5);
  expect(seen[seen.length - 1]).toBeGreaterThan(0.995);
  // and a sideways turn after all that still works
  await page.mouse.move(x, y0);
  await page.mouse.down();
  await page.mouse.move(x + 120, y0, { steps: 6 });
  await page.mouse.up();
  const q1 = (await cam(page)).q;
  expect(Math.abs(q1.reduce((s, v, k) => s + v * q0[k]!, 0))).toBeLessThan(0.99);
  // pan has no edge either
  for (let i = 0; i < 6; i++) {
    await page.keyboard.down('Shift');
    await page.mouse.move(x, y0);
    await page.mouse.down();
    await page.mouse.move(x - 400, y0 + 60, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.up('Shift');
  }
  const far = (await cam(page)).target;
  expect(Math.hypot(...far)).toBeGreaterThan(2);
  await page.getByRole('button', { name: 'Reset view' }).click();
  await page.waitForTimeout(700);
  const home = await cam(page);
  expect(home.zoom).toBeCloseTo(0.78, 3);
  expect(Math.hypot(...home.target)).toBeLessThan(1e-9);
  expect(errors).toEqual([]);
  await context.close();
});

test('3D map: zooming toward a point keeps it under the pointer, down to a million times, then Reset returns home', async () => {
  const { page, context, errors } = await start();
  if (!(await hasGl(page))) {
    await context.close();
    test.skip(true, 'no WebGL in this browser');
    return;
  }
  const at = await centreOf(page, 1);
  // Each step aims at where the marker is now (a mouse has whole pixels), so it can be followed all the way in.
  let here = at;
  for (let i = 0; i < 40 && (await cam(page)).zoom < 1.2e6; i++) {
    await page.mouse.move(here.x, here.y);
    await page.mouse.wheel(0, -600);
    await page.waitForTimeout(120);
    here = await centreOf(page, 1);
  }
  await page.waitForTimeout(400);
  expect((await cam(page)).zoom).toBeGreaterThan(1e6);
  const now = await centreOf(page, 1);
  expect(Math.hypot(now.x - here.x, now.y - here.y)).toBeLessThan(1.5);
  // the drawn point agrees with the marker even here: no float jitter, nothing clipped
  expect(await alphaAt(page, now.x, now.y)).toBeGreaterThan(127);
  const c = await cam(page);
  expect(c.target.every(Number.isFinite)).toBe(true);
  // a small drag at this depth still moves smoothly rather than jumping
  const before = await centreOf(page, 1);
  await page.keyboard.down('Shift');
  await page.mouse.move(now.x, now.y);
  await page.mouse.down();
  await page.mouse.move(now.x + 30, now.y, { steps: 5 });
  await page.keyboard.up('Shift');
  await page.mouse.up();
  const after = await centreOf(page, 1);
  expect(Math.abs(after.x - before.x - 30)).toBeLessThan(3);
  await page.getByRole('button', { name: 'Reset view' }).click();
  await expect.poll(async () => (await cam(page)).zoom, { timeout: 4000 }).toBeCloseTo(0.78, 2);
  expect(errors).toEqual([]);
  await context.close();
});

test('3D map: close up, the neighbours of the selected passage are traced with labels, and clicking one moves on', async () => {
  const { page, context, errors } = await start();
  if (!(await hasGl(page))) {
    await context.close();
    test.skip(true, 'no WebGL in this browser');
    return;
  }
  const at = await centreOf(page, 1);
  await page.mouse.click(at.x, at.y);
  await expect(page.getByTestId('select-mark')).toHaveCount(1);
  // far out there are lines but no labels
  await expect(page.getByTestId('nbr-label')).toHaveCount(0);
  // follow the selected point in until its neighbours are close enough to be on screen
  for (let i = 0; i < 14 && (await page.getByTestId('nbr-label').count()) === 0; i++) {
    const m = await centreOf(page, 1);
    await page.mouse.move(m.x, m.y);
    await page.mouse.wheel(0, -500);
    await page.waitForTimeout(250);
  }
  expect((await cam(page)).zoom).toBeGreaterThan(6);
  await expect
    .poll(() => page.getByTestId('nbr-label').count(), { timeout: 4000 })
    .toBeGreaterThan(0);
  const texts = await page.getByTestId('nbr-label').allTextContents();
  for (const t of texts) expect(t.trim().length).toBeGreaterThan(2);
  expect(await page.getByTestId('nbr-line').count()).toBeGreaterThan(0);
  // click the first neighbour: the selection ring moves onto it
  const ringBefore = (await page.locator('.sp-obs-view3d .sp-obs-selring').boundingBox())!;
  const p = (await page.getByTestId('nbr-point').first().boundingBox())!;
  await page.mouse.click(p.x + p.width / 2, p.y + p.height / 2);
  await page.waitForTimeout(500);
  const ringAfter = (await page.locator('.sp-obs-view3d .sp-obs-selring').boundingBox())!;
  const moved = Math.hypot(ringAfter.x - ringBefore.x, ringAfter.y - ringBefore.y);
  expect(moved).toBeGreaterThan(10);
  expect(errors).toEqual([]);
  await context.close();
});

test('3D map: W/A/S/D and Q/E fly while the map has focus, and typing in a text field does not', async () => {
  const { page, context, errors } = await start();
  if (!(await hasGl(page))) {
    await context.close();
    test.skip(true, 'no WebGL in this browser');
    return;
  }
  const map = page.getByTestId('map-3d');
  await map.focus();
  // Flying is frame-timed, so a bigger map (more pixels per frame in software GL) flies slower: hold each key until
  // the camera has moved, not for a fixed time.
  const hold = async (key: string, moved: () => Promise<boolean>) => {
    await page.keyboard.down(key);
    try {
      await expect.poll(moved, { timeout: 8000 }).toBe(true);
    } finally {
      await page.keyboard.up(key);
    }
  };
  const c0 = await cam(page);
  await hold('w', async () => (await cam(page)).zoom > c0.zoom * 1.5);
  const c1 = await cam(page);
  const far = (a: Cam, b: Cam) =>
    Math.hypot(a.target[0] - b.target[0], a.target[1] - b.target[1], a.target[2] - b.target[2]);
  await hold('d', async () => far(await cam(page), c1) > 0.01);
  const cd = await cam(page);
  await hold('e', async () => far(await cam(page), cd) > 0.01);
  const c2 = await cam(page);
  expect(far(c2, c1)).toBeGreaterThan(0.01);
  await hold('s', async () => (await cam(page)).zoom < c2.zoom);
  // a text field keeps its letters
  const input = page.getByTestId('query-input');
  await input.click();
  const before = await cam(page);
  await page.keyboard.type('wasdqe');
  await page.waitForTimeout(300);
  await expect(input).toHaveValue(/wasdqe$/);
  const after = await cam(page);
  expect(after.zoom).toBe(before.zoom);
  expect(after.target).toEqual(before.target);
  expect(errors).toEqual([]);
  await context.close();
});
