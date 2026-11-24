import { EFFECT_PALETTES } from '../../../ui/tokens';
import {
  BLEND_MODES,
  BORDER_STYLES,
  ENGINE_MARK_THEMES,
  FX_RANGE,
  MARK_DEFAULTS,
  PASSAGE_DEFAULTS,
  PASSAGE_THEMES,
  TEXT_DEFAULTS,
} from './types';
import type { MarkTheme, PassageTheme } from '../../../api/types';
import type {
  BlendMode,
  BorderStyle,
  DrawEffect,
  EffectsConfig,
  MarkEffect,
  MarkStyle,
  PassageEffect,
  PassageStyle,
  TextEffect,
} from './types';

export { EFFECT_PALETTES, FX_RANGE };

export interface EffectPreset {
  id: string;
  name: string;
  description: string;
  marks: Partial<MarkEffect> & { style: MarkStyle };
  passages: Partial<PassageEffect> & { theme: PassageStyle };
  /** Text settings a preset carries (user presets saved from the drawer do). */
  text?: Partial<TextEffect>;
  /** Short line about the look, shown with the live sample. */
  sampleNote?: string;
  builtin: boolean;
}

export const BUILTIN_PRESETS: readonly EffectPreset[] = [
  {
    id: 'quiet',
    name: 'Quiet underline',
    description: 'A thin grey underline. Nothing shouts.',
    marks: { style: 'underline', color: '#78716c', thickness: 1.5, offset: 3, intensity: 1 },
    passages: { theme: 'hover_all', color: '#78716c', intensity: 0.4 },
    builtin: true,
  },
  {
    id: 'riso',
    name: 'Pink overprint',
    description:
      'Fluorescent pink ink printed slightly off register, with blue passages. (The zine studio has a separate Riso print-ink mode.)',
    marks: {
      style: 'riso_overprint',
      color: '#ff48b0',
      intensity: 0.8,
      offset: 3,
      misX: 3,
      misY: 1.8,
    },
    passages: { theme: 'hover_all', color: '#0078bf', intensity: 0.55 },
    builtin: true,
  },
  {
    id: 'archive',
    name: 'Struck through',
    description: 'The replaced word struck through above, in archive red.',
    marks: { style: 'strike_ghost', color: '#b91c1c', ghostOpacity: 0.6 },
    passages: { theme: 'outline', color: '#475569', thickness: 1.5 },
    builtin: true,
  },
  {
    id: 'night',
    name: 'Yellow bleed',
    description: 'Yellow ink bleed with cyan passage trails. It reads well on dark paper.',
    marks: { style: 'ink_bleed', color: '#ffe800', intensity: 0.9, bleed: 0.9 },
    passages: { theme: 'trail', color: '#00e5ff', intensity: 0.7 },
    builtin: true,
  },
];

const STORAGE_KEY = 'speculate.effects.presets';

export function loadUserPresets(): EffectPreset[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p): p is EffectPreset =>
        Boolean(p) && typeof p === 'object' && typeof (p as EffectPreset).id === 'string',
    );
  } catch {
    return [];
  }
}

function store(list: EffectPreset[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    /* storage blocked: presets simply do not persist */
  }
}

export function saveUserPreset(
  name: string,
  cfg: Pick<EffectsConfig, 'marks' | 'passages'> & { text?: TextEffect },
): EffectPreset {
  const clean = name.trim().slice(0, 40) || 'My preset';
  const id = `user-${clean.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  const preset: EffectPreset = {
    id,
    name: clean,
    description: 'Saved from the Effects drawer.',
    marks: { ...cfg.marks },
    passages: { ...cfg.passages },
    ...(cfg.text ? { text: { ...cfg.text } } : {}),
    builtin: false,
  };
  store([...loadUserPresets().filter((p) => p.id !== id), preset]);
  return preset;
}

export function deleteUserPreset(id: string): void {
  store(loadUserPresets().filter((p) => p.id !== id));
}

export function allPresets(): EffectPreset[] {
  return [...BUILTIN_PRESETS, ...loadUserPresets()];
}

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/** A finite number kept inside the range the drawer offers, so stored junk can never break the layout. */
function ranged(v: unknown, fallback: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, num(v, fallback)));
}

/** The numeric drawing fields, each held to its FX_RANGE (every field of DrawEffect except colour and intensity). */
const DRAW_NUMBERS = [
  'padX',
  'padY',
  'marginX',
  'marginY',
  'borderWidth',
  'shadow',
  'misX',
  'misY',
  'misAngle',
  'bleed',
  'grain',
  'roughness',
  'wobble',
  'skew',
  'jitter',
] as const satisfies readonly (keyof DrawEffect & keyof typeof FX_RANGE)[];

/** Resolve the drawing fields shared by marks and passages from stored junk, clamped, with per-field fallbacks. */
function resolveDraw(
  src: Record<string, unknown>,
  d: DrawEffect,
  fallback: Partial<Pick<DrawEffect, (typeof DRAW_NUMBERS)[number]>>,
): Omit<DrawEffect, 'color' | 'intensity'> {
  const nums = {} as Record<(typeof DRAW_NUMBERS)[number], number>;
  for (const k of DRAW_NUMBERS)
    nums[k] = ranged(src[k], fallback[k] ?? d[k], FX_RANGE[k][0], FX_RANGE[k][1]);
  return {
    ...nums,
    borderStyle:
      BORDER_STYLES.find((b): b is BorderStyle => b === src.borderStyle) ?? d.borderStyle,
    blend: BLEND_MODES.find((b): b is BlendMode => b === src.blend) ?? d.blend,
    overprint: typeof src.overprint === 'boolean' ? src.overprint : d.overprint,
    tidy: typeof src.tidy === 'boolean' ? src.tidy : d.tidy,
  };
}

/**
 * The effective effects for a variant: `format.block.effects` wins; otherwise the variant's own engine themes
 * (`mark_theme`, `passage_theme`) with default parameters.
 */
export function resolveEffects(
  effects:
    | {
        preset?: string | null;
        marks?: Record<string, unknown>;
        passages?: Record<string, unknown>;
        text?: Record<string, unknown>;
      }
    | undefined,
  markTheme: MarkTheme,
  passageTheme: PassageTheme,
): EffectsConfig {
  const fallbackStyle: MarkStyle = markTheme;
  const m = effects?.marks ?? {};
  const style = (
    typeof m.style === 'string' && m.style in MARK_DEFAULTS ? m.style : fallbackStyle
  ) as MarkStyle;
  const d = MARK_DEFAULTS[style];
  // Compositions stored before the full controls: the riso off-register distance was `offset` (and 60% of it down),
  // and the ink bleed level followed the intensity. Carry both over so those compositions render as they always did.
  const intensity = ranged(m.intensity, d.intensity, ...FX_RANGE.intensity);
  const legacyOffset =
    style === 'riso_overprint' ? ranged(m.offset, d.offset, ...FX_RANGE.offset) : 0;
  const marks: MarkEffect = {
    style,
    color: typeof m.color === 'string' ? m.color : d.color,
    intensity,
    thickness: ranged(m.thickness, d.thickness, ...FX_RANGE.thickness),
    offset: ranged(m.offset, d.offset, ...FX_RANGE.offset),
    radius: ranged(m.radius, d.radius, ...FX_RANGE.radius),
    ghostOpacity: ranged(m.ghostOpacity, d.ghostOpacity, ...FX_RANGE.ghostOpacity),
    citations: m.citations === 'notes' || m.citations === 'off' ? m.citations : 'margin',
    ...resolveDraw(m, d, {
      misX: style === 'riso_overprint' ? legacyOffset : d.misX,
      misY: style === 'riso_overprint' ? Math.round(legacyOffset * 6) / 10 : d.misY,
      bleed: style === 'ink_bleed' ? intensity : d.bleed,
    }),
  };
  const p = effects?.passages ?? {};
  const theme: PassageStyle =
    PASSAGE_THEMES.find((t) => t === p.theme) ??
    PASSAGE_THEMES.find((t) => t === passageTheme) ??
    'hover_all';
  const passages: PassageEffect = {
    theme,
    color: typeof p.color === 'string' ? p.color : PASSAGE_DEFAULTS.color,
    intensity: ranged(p.intensity, PASSAGE_DEFAULTS.intensity, ...FX_RANGE.intensity),
    thickness: ranged(p.thickness, PASSAGE_DEFAULTS.thickness, ...FX_RANGE.thickness),
    trail: Math.round(ranged(p.trail, PASSAGE_DEFAULTS.trail, ...FX_RANGE.trail)),
    ...resolveDraw(p, PASSAGE_DEFAULTS, {}),
  };
  const t = effects?.text ?? {};
  const R = FX_RANGE;
  const text: TextEffect = {
    weight: Math.round(ranged(t.weight, TEXT_DEFAULTS.weight, ...R.weight) / 100) * 100,
    wordSpacing: ranged(t.wordSpacing, TEXT_DEFAULTS.wordSpacing, ...R.wordSpacing),
    paragraphSpacing: ranged(
      t.paragraphSpacing,
      TEXT_DEFAULTS.paragraphSpacing,
      ...R.paragraphSpacing,
    ),
    indent: ranged(t.indent, TEXT_DEFAULTS.indent, ...R.indent),
  };
  return { preset: effects?.preset ?? null, marks, passages, text };
}

/** Apply a preset on top of the style defaults. */
export function applyPreset(preset: EffectPreset): EffectsConfig {
  const marks: MarkEffect = { ...MARK_DEFAULTS[preset.marks.style], ...preset.marks };
  // A riso preset saved before the full controls carries only `offset`: read it as the misregistration it was.
  if (marks.style === 'riso_overprint' && preset.marks.misX === undefined) {
    marks.misX = preset.marks.offset ?? marks.misX;
    marks.misY = preset.marks.misY ?? Math.round(marks.misX * 6) / 10;
  }
  return {
    preset: preset.id,
    marks,
    passages: { ...PASSAGE_DEFAULTS, ...preset.passages },
    text: { ...TEXT_DEFAULTS, ...preset.text },
  };
}

/** The `block.effects` object to store (the whole resolved config, so any renderer works without the library). */
export function effectsPayload(cfg: EffectsConfig): {
  preset: string | null;
  marks: Record<string, unknown>;
  passages: Record<string, unknown>;
  text: Record<string, unknown>;
} {
  return {
    preset: cfg.preset,
    marks: { ...cfg.marks },
    passages: { ...cfg.passages },
    text: { ...cfg.text },
  };
}

/** The engine `mark_theme` closest to a style (new styles fall back to `block`). */
export function engineThemeFor(style: MarkStyle): MarkTheme {
  return ENGINE_MARK_THEMES.find((t) => t === style) ?? 'block';
}
