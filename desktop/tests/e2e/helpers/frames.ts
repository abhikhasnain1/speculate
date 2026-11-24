// Frame-time measurement for performance specs: records requestAnimationFrame gaps while `action` runs.
import type { Page } from '@playwright/test';

export interface FrameStats {
  frames: number;
  p50: number;
  p95: number;
  max: number;
  over50: number;
  ms: number;
}

export async function measureFrames(page: Page, action: () => Promise<void>): Promise<FrameStats> {
  await page.evaluate(() => {
    const w = window as unknown as { __f: number[]; __stop: boolean };
    w.__f = [];
    w.__stop = false;
    let last = performance.now();
    const tick = (t: number) => {
      w.__f.push(t - last);
      last = t;
      if (!w.__stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const t0 = Date.now();
  await action();
  const ms = Date.now() - t0;
  const gaps = await page.evaluate(() => {
    const w = window as unknown as { __f: number[]; __stop: boolean };
    w.__stop = true;
    return w.__f.slice(2);
  });
  const s = [...gaps].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.floor(s.length * q))] ?? 0;
  return {
    frames: gaps.length,
    p50: Math.round(at(0.5) * 10) / 10,
    p95: Math.round(at(0.95) * 10) / 10,
    max: Math.round((s[s.length - 1] ?? 0) * 10) / 10,
    over50: gaps.filter((g) => g > 50).length,
    ms,
  };
}
