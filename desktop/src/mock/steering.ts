// Theme steering for the mock (R11 3C). Mirrors engine/wisp_slice/v2/steering.py with invented numbers: a word's fit with a
// theme is a steady pseudo-random amount, raised when the theme's phrases mention the word (or begin the same way), and
// the soft re-rank blends it with the order the words already stand in. Nothing here is real data.

export interface MockSteer {
  key: string;
  kind: 'theme' | 'label' | 'phrases';
  name: string;
  strength: number;
  /** What the theme says, lower-cased: its phrases, or its name for a label. */
  text: string;
}
export type SteerError = { error: { code: string; message: string; status: number } };

const DEFAULT_STRENGTH = 0.6;
const jitter = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
};
const words = (s: string): string[] => s.toLowerCase().match(/[a-z']+/g) ?? [];

const phrasesName = (phrases: string[]): string => {
  const first = phrases[0] ?? 'your theme';
  const short = first.length > 28 ? `${first.slice(0, 27)}…` : first;
  return phrases.length > 1 ? `${short} +${phrases.length - 1}` : short;
};

interface Ext {
  ext: Record<string, unknown>;
}
interface SavedTheme {
  id: string;
  db_id: string;
  name: string;
  spec: { phrases?: string[]; search?: { text: string } | null };
}
interface SavedLabel {
  id: string;
  db_id: string;
  name: string;
}

/** The steer of a request body ({theme_id | label_id | phrases | theme, strength?}), checked against the database. */
export function resolveSteer(engine: Ext, dbId: string, raw: unknown): MockSteer | SteerError {
  const bad = (message: string, status = 422, code = 'invalid_steer'): SteerError => ({
    error: { code, message, status },
  });
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    return bad('steer must be an object.');
  const b = raw as Record<string, unknown>;
  const sources = ['theme_id', 'label_id', 'phrases', 'theme'].filter(
    (k) => b[k] !== undefined && b[k] !== null,
  );
  if (sources.length !== 1)
    return bad('Steer toward exactly one of: a saved theme, a saved label, phrases, a theme.');
  const strength = b.strength === undefined ? DEFAULT_STRENGTH : Number(b.strength);
  if (!(strength >= 0 && strength <= 1)) return bad('strength must be a number from 0 to 1.');
  const kind = sources[0]!;
  if (kind === 'theme_id') {
    const saved = (
      (engine.ext['themes'] as { saved?: SavedTheme[] } | undefined)?.saved ?? []
    ).find((t) => t.id === b.theme_id);
    if (!saved) return bad(`theme ${String(b.theme_id)} was not found.`, 404, 'theme_not_found');
    if (saved.db_id !== dbId) return bad('That theme belongs to another database.');
    return {
      key: `t:${saved.id}`,
      kind: 'theme',
      name: saved.name,
      strength,
      text: `${saved.name} ${(saved.spec.phrases ?? []).join(' ')} ${saved.spec.search?.text ?? ''}`.toLowerCase(),
    };
  }
  if (kind === 'label_id') {
    const label = (
      (engine.ext['labels'] as { labels?: SavedLabel[] } | undefined)?.labels ?? []
    ).find((l) => l.id === b.label_id);
    if (!label) return bad(`label ${String(b.label_id)} was not found.`, 404, 'label_not_found');
    if (label.db_id !== dbId) return bad('That label belongs to another database.');
    return {
      key: `l:${label.id}`,
      kind: 'label',
      name: label.name,
      strength,
      text: label.name.toLowerCase(),
    };
  }
  const list = kind === 'phrases' ? b.phrases : (b.theme as { phrases?: unknown } | null)?.phrases;
  const phrases = Array.isArray(list)
    ? list.filter((p): p is string => typeof p === 'string' && p.trim() !== '')
    : [];
  if (phrases.length === 0) return bad('Give the theme some phrases.', 422, 'theme_needs_anchor');
  return {
    key: `p:${phrases.join('|')}`,
    kind: 'phrases',
    name: phrasesName(phrases),
    strength,
    text: phrases.join(' ').toLowerCase(),
  };
}

export const isSteerError = (r: MockSteer | SteerError): r is SteerError => 'error' in r;
export const steerInfo = (s: MockSteer) => ({ kind: s.kind, name: s.name, strength: s.strength });

/** The invented score of a word against a theme. */
export function wordScore(s: MockSteer, word: string): number {
  const w = word.toLowerCase();
  const toks = words(s.text);
  let v = jitter(`${s.key}|${w}`) * 0.5;
  if (toks.includes(w)) v += 1;
  else if (w.length >= 4 && toks.some((t) => t.length >= 4 && t.slice(0, 4) === w.slice(0, 4)))
    v += 0.6;
  return v;
}

/** The soft re-rank: the same blend as the engine's `blend_order`. Returns the new order and each word's fit (0 to 1). */
export function blendOrder(
  scores: (number | null)[],
  strength: number,
): { order: number[]; fit: (number | null)[] } {
  const n = scores.length;
  const known = scores.filter((x): x is number => x !== null);
  const flat = {
    order: scores.map((_, i) => i),
    fit: scores.map((x) => (x === null ? null : 0.5)),
  };
  if (n < 2 || known.length < 2) return flat;
  const mean = known.reduce((a, b) => a + b, 0) / known.length;
  const sd = Math.sqrt(known.reduce((a, b) => a + (b - mean) ** 2, 0) / known.length);
  if (sd < 1e-9) return flat;
  const fit = scores.map((x) =>
    x === null ? null : (Math.min(2, Math.max(-2, (x - mean) / sd)) + 2) / 4,
  );
  const key = fit.map((f, i) => (1 - strength) * (1 - i / (n - 1)) + strength * (f ?? 0.5));
  const order = scores.map((_, i) => i).sort((a, b) => key[b]! - key[a]! || a - b);
  return { order, fit };
}

export function steerOrder(s: MockSteer, forms: string[]) {
  return blendOrder(
    forms.map((f) => wordScore(s, f)),
    s.strength,
  );
}

export const CLEAR_UNITS = 2;
