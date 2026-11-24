// Mock behaviour for the poem drift meter (engine v2/steering.py): POST /v2/variants/:id/drift. It reads and never writes.
// The numbers are invented but steady: each swap moves the poem by how much better the new word fits the theme than the
// old one (the mock's own word score), the noise band grows with the square root of the number of swaps, and a first ask
// answers "computing" for a moment, as the real engine's background run does. Candidate ranking and the steered click live
// in compose-language.ts and the core mock (they share ../steering.ts).
import type { MockEngine, MockResponse } from '../engine';
import type { Mark } from '../../api/types';
import { CLEAR_UNITS, isSteerError, resolveSteer, steerInfo, wordScore } from '../steering';
import type { MockSteer } from '../steering';
import type { ExtContext } from './index';

interface Core {
  ok(body: unknown, status?: number): MockResponse;
  err(code: string, message: string, status?: number, details?: unknown): MockResponse;
  nf(kind: string, id?: string): MockResponse;
  variantStore: Map<
    string,
    { id: string; current_text: string; group_id: string | null; revision: number; marks: Mark[] }
  >;
  groups: { id: string; db_id?: string }[];
  ext: Record<string, unknown>;
}

const COMPUTE_MS = 700;
const LONG_WORDS = 300;
const started = new Map<string, number>();

export function handle(engine: MockEngine, ctx: ExtContext): MockResponse | null {
  if (ctx.method !== 'POST' || ctx.seg[0] !== 'variants' || ctx.seg[2] !== 'drift' || !ctx.seg[1])
    return null;
  const core = engine as unknown as Core;
  const v = core.variantStore.get(ctx.seg[1]);
  if (!v) return core.nf('variant', ctx.seg[1]);
  const body = ctx.body as { steer?: unknown; expected_revision?: unknown };
  if (body.steer === undefined || body.steer === null)
    return core.err('invalid_steer', 'Choose a theme to measure toward.', 422);
  if (body.expected_revision !== undefined && body.expected_revision !== v.revision)
    return core.err('stale_revision', 'The variant changed since it was loaded.', 409, {
      current_revision: v.revision,
    });
  const marks = v.marks.filter((m) => m.current !== m.original);
  const base = { variant_id: v.id, revision: v.revision, threshold: CLEAR_UNITS };
  if (marks.length === 0 || !v.group_id) return core.ok({ ...base, status: 'none', swaps: 0 });
  const group = core.groups.find((g) => g.id === v.group_id);
  const r = resolveSteer(core, group?.db_id ?? '', body.steer);
  if (isSteerError(r)) return core.err(r.error.code, r.error.message, r.error.status);
  const words = v.current_text.split(/\s+/).filter(Boolean).length;
  const trials = words <= 200 ? 80 : 50;
  const info = {
    ...base,
    swaps: marks.length,
    theme: steerInfo(r),
    words,
    long: words >= LONG_WORDS,
  };
  const key = `${v.id}|${v.revision}|${r.key}`;
  const t0 = started.get(key) ?? Date.now();
  started.set(key, t0);
  const total = 2 + trials + marks.length;
  const elapsed = Date.now() - t0;
  if (elapsed < COMPUTE_MS)
    return core.ok({
      ...info,
      status: 'computing',
      progress: { done: Math.floor((total * elapsed) / COMPUTE_MS), total },
    });
  return core.ok({ ...info, status: 'ready', ...measure(r, marks, words) });
}

function measure(s: MockSteer, marks: Mark[], words: number) {
  const k = marks.length;
  const per = 0.006;
  const gains = marks.map((m) => wordScore(s, m.current) - wordScore(s, m.original));
  const delta = gains.reduce((a, b) => a + b, 0) * per;
  const sd = 0.0022 * Math.sqrt(k) * (words >= LONG_WORDS ? 1.4 : 1);
  const mean = 0.0004 * k;
  const units = (delta - mean) / sd;
  const verdict = units >= CLEAR_UNITS ? 'toward' : units <= -CLEAR_UNITS ? 'away' : 'none';
  const sd1 = sd / Math.sqrt(k);
  const sign = delta >= 0 ? 1 : -1;
  const movers = marks
    .map((m, i) => {
      const effect = gains[i]! * per - mean / k;
      return {
        char_start: m.start,
        char_end: m.end,
        before: m.original,
        after: m.current,
        pos: m.pos,
        effect,
        units: effect / sd1,
      };
    })
    .filter((m) => sign * m.units >= CLEAR_UNITS)
    .sort((a, b) => -sign * a.effect + sign * b.effect)
    .slice(0, 3);
  return {
    delta,
    units,
    verdict,
    noise: {
      mean,
      sd,
      trials: words <= 200 ? 80 : 50,
      low: mean - CLEAR_UNITS * sd,
      high: mean + CLEAR_UNITS * sd,
    },
    movers,
    measured: k,
    seconds: 1.8,
  };
}
