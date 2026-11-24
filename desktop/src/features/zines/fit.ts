// Auto-fit: a binary search for the largest font size at which text fits its frame. The measurement is injected, so the
// same search runs against real DOM layout (in the renderer, the same one that prints) and against a fake in tests.

export interface FitRange {
  min: number;
  max: number;
  /** Search precision in u. */
  step?: number;
}
export interface FitResult {
  size: number;
  /** True when even the minimum size does not fit. */
  overflow: boolean;
}

export function fitSize(range: FitRange, fits: (size: number) => boolean): FitResult {
  const step = range.step ?? 0.05;
  const lo0 = Math.min(range.min, range.max);
  const hi0 = Math.max(range.min, range.max);
  if (fits(hi0)) return { size: hi0, overflow: false };
  if (!fits(lo0)) return { size: lo0, overflow: true };
  let lo = lo0;
  let hi = hi0;
  while (hi - lo > step) {
    const m = (lo + hi) / 2;
    if (fits(m)) lo = m;
    else hi = m;
  }
  return { size: lo, overflow: false };
}

/** Cache keyed by content, box and fonts (plan: measured sizes are reused across edits that change nothing). */
export class FitCache {
  private map = new Map<string, FitResult>();
  constructor(private readonly limit = 600) {}
  key(parts: readonly (string | number | boolean | null)[]): string {
    return parts.join('\u241f');
  }
  get(key: string): FitResult | undefined {
    const v = this.map.get(key);
    if (v) {
      this.map.delete(key);
      this.map.set(key, v);
    }
    return v;
  }
  set(key: string, value: FitResult): void {
    this.map.set(key, value);
    if (this.map.size > this.limit) this.map.delete(this.map.keys().next().value as string);
  }
  clear(): void {
    this.map.clear();
  }
  get size(): number {
    return this.map.size;
  }
}
export const fitCache = new FitCache();

/** The default search range for a text frame. */
export function fitRange(f: {
  size: number;
  min_size: number | null;
  max_size: number | null;
}): FitRange {
  const max = f.max_size ?? f.size;
  const min = f.min_size ?? Math.max(0.8, max * 0.3);
  return { min: Math.min(min, max), max };
}
