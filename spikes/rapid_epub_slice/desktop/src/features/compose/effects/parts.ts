// The one place that turns (mark, effect, context) into class names and CSS variables. React components render these;
// the Compose editor's ProseMirror decorations apply the very same parts, so screen, editor and print agree.
import { parseColor } from '../../../ui/color';
import { contrast } from '../../../ui/color';
import { DARK_INK, fillOnGround, inkFor, legibleFill, withAlpha } from './ink';
import { FILL_STYLES, FX_RANGE, GHOST_ROOM, STANDING_LEADING_BUMP, STYLE_BOX } from './types';
import type {
  DrawEffect,
  MarkEffect,
  MarkLike,
  PassageEffect,
  RenderContext,
  TextEffect,
} from './types';

export interface MarkParts {
  className: string;
  vars: Record<string, string>;
  data: Record<string, string>;
  /** The replaced word, drawn struck-through above (strike_ghost). */
  ghost?: string;
  /** A tick in the margin beside the line (marginal_tick). */
  tick?: boolean;
  /** The citation number drawn after the word (cite_sup, cite_sub). */
  cite?: { text: string; sub: boolean };
  /** The number repeated in the page margin, aligned to the line (cite_*, when citations are "margin"). */
  margin?: string;
}

export const BLEED_LEVELS = 4;
/** How far (em) a riso layer may hang past the word before "Keep text tidy" must make room for it. */
const RISO_FREE_OVERHANG = 0.14;
/** The faintest the struck ghost may go, as contrast against the paper: a floor, so it is never lost, not a target. */
export const GHOST_MIN_CONTRAST = 1.4;
export function bleedLevel(intensity: number): number {
  return Math.max(1, Math.min(BLEED_LEVELS, 1 + Math.round(intensity * 3)));
}

const varsCache = new Map<string, Record<string, string>>();

/** Styles whose fill is a layer behind the word (a ::before). Block and rounded join it when an effect needs a layer. */
function usesLayer(e: MarkEffect): boolean {
  if (e.style === 'riso_overprint' || e.style === 'ink_bleed') return true;
  if (e.style !== 'block' && e.style !== 'rounded') return false;
  return needsLayer(e);
}
/** A filled shape needs a layer of its own when it is shifted, turned, overprinted or blended. */
function needsLayer(e: DrawEffect): boolean {
  return Boolean(e.misX || e.misY || e.misAngle || e.overprint || e.blend !== 'auto');
}
function usesTransform(e: DrawEffect): boolean {
  return Boolean(e.wobble || e.jitter || e.skew);
}

/** A repeatable pseudo-random number in [-1, 1) for the nth changed word: wobble and jitter must not change on reload. */
export function seeded(n: number, salt: number): number {
  const x = Math.sin((n + 1) * 12.9898 + salt * 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

/** Speckle for the ink: an SVG turbulence tile as a CSS image (alpha grows with `grain`). */
export function grainImage(grain: number, ground: string): string {
  const a = (grain * 2.4).toFixed(2);
  const b = (-grain * 0.75).toFixed(2);
  const v = inkFor(ground) === DARK_INK ? 0 : 1; // dark speckle on light paper, light on dark
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='90' height='90'><filter id='g'>` +
    `<feTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='2' stitchTiles='stitch'/>` +
    `<feColorMatrix values='0 0 0 0 ${v} 0 0 0 0 ${v} 0 0 0 0 ${v} 0 0 0 ${a} ${b}'/></filter>` +
    `<rect width='100%' height='100%' filter='url(%23g)'/></svg>`;
  return `url("data:image/svg+xml,${svg.replace(/"/g, "'")}")`;
}

/**
 * How much taller each line must be (as a line-height number, added to the block's leading) so this effect never
 * touches the line above or below. The style's own default box costs nothing: it is already inside the composition's
 * standing bump, so compositions that never touched the new controls keep their line height exactly.
 * `size` is the block font size in px (border, shadow and wobble are px).
 */
export function markLeadingExtra(effect: MarkEffect, size = 18): number {
  if (!effect.tidy) return 0;
  const px = (n: number) => n / Math.max(4, size);
  const box = STYLE_BOX[effect.style];
  let extra = 2 * (effect.padY + effect.marginY) - 2 * (box.padY + box.marginY);
  extra += 2 * px(effect.borderWidth) + 0.5 * px(effect.shadow);
  extra += 2 * px(effect.wobble) + 2 * 0.044 * effect.jitter;
  // Riso's own 0.1em of vertical overhang is already inside the standing bump; only what goes past it needs room
  if (effect.style === 'riso_overprint')
    extra += 2 * Math.max(0, px(Math.abs(effect.misY)) - RISO_FREE_OVERHANG);
  else extra += 2 * px(Math.abs(effect.misY));
  if (effect.style === 'cite_sup' || effect.style === 'cite_sub') extra += 0.2;
  return Math.max(0, Math.round(extra * 1000) / 1000);
}

/**
 * The CSS variables a block of composition text needs for the effects' text settings and layout behaviour. Put them on
 * the element that holds the text (the editor sheet, a zine frame): the shared stylesheet reads them.
 */
export function effectScopeStyle(
  cfg: { marks: MarkEffect; text: TextEffect },
  size = 18,
): Record<string, string> {
  const v: Record<string, string> = {
    '--fx-word-gap': `${cfg.text.wordSpacing}em`,
    '--fx-leading-bump': String(
      Math.round((STANDING_LEADING_BUMP + markLeadingExtra(cfg.marks, size)) * 1000) / 1000,
    ),
    '--fx-para-gap': `${cfg.text.paragraphSpacing}em`,
    '--fx-indent': `${cfg.text.indent}em`,
  };
  if (cfg.text.weight > 0) v['--fx-weight'] = String(cfg.text.weight);
  if (cfg.marks.style === 'strike_ghost') v['--fx-ghost-room'] = String(GHOST_ROOM);
  return v;
}

/**
 * A length stored in px as a CSS length. Compose draws at its own block size (`emBase` unset: plain px, exactly as
 * before). A zine frame draws the same text at another size, so it passes Compose's block size as `emBase` and every
 * px value becomes em of the frame's own text: the effect keeps Compose's proportions at any size, with auto-fit too.
 */
export function pxLength(n: number, emBase?: number): string {
  if (!emBase) return `${n}px`;
  return `${Math.round((n / emBase) * 10000) / 10000}em`;
}

/** True for a colour with no ink in it (an ink that is not on the plate being drawn). */
function invisible(colour: string): boolean {
  try {
    return parseColor(colour).a === 0;
  } catch {
    return false;
  }
}

/** What kind of shape a highlight is, which decides which of the shared drawing fields reach it. */
interface Shape {
  /** A filled shape: it takes grain, roughness, a layer behind the word and overprint. */
  fill: boolean;
  /** Its fill lives on a layer behind the word (misregistered, turned, overprinted or blended). */
  layered: boolean;
  /** Corner radius in px the roughness starts from. */
  radiusBase: number;
  /** Riso overprint: its layer is positioned by `--fx-dx/--fx-dy` and covers the word, not by `--fx-mx/--fx-my`. */
  riso?: boolean;
  /** Ink bleed: the soak is the SVG filter, so no text-shadow glow and no horizontal room. */
  bleed?: boolean;
}

/**
 * The CSS variables of the drawing fields every highlight shares (marks and passages): box, border, shadow, skew, grain,
 * roughness, misregistration, the lean room, blend. `L` turns a px value into Compose's px or a zine's em.
 */
function drawVars(
  e: DrawEffect,
  ctx: RenderContext,
  emBase: number | undefined,
  sh: Shape,
): Record<string, string> {
  const L = (n: number) => pxLength(n, emBase);
  const v: Record<string, string> = {};
  const colour = e.color;
  const tshadow: string[] = [];
  v['--fx-padx'] = `${e.padX}em`;
  v['--fx-pady'] = `${e.padY}em`;
  v['--fx-mgnx'] = `${e.marginX}em`;
  v['--fx-mgny'] = `${e.marginY}em`;
  if (e.borderWidth > 0 && e.borderStyle !== 'none') {
    v['--fx-bw'] = L(e.borderWidth);
    v['--fx-bs'] = e.borderStyle;
    v['--fx-bcol'] = withAlpha(colour, Math.max(0.4, e.intensity));
  }
  if (e.shadow > 0)
    v['--fx-shadow'] =
      `0 ${L(1)} ${L(e.shadow)} rgb(0 0 0 / ${ctx.blend === 'screen' ? 0.6 : 0.3})`;
  if (e.skew) v['--fx-skew'] = `${e.skew}deg`;
  if (sh.fill && e.grain > 0) v['--fx-grain'] = grainImage(e.grain, ctx.ground);
  if (sh.fill && e.roughness > 0) {
    const r = e.roughness;
    const f = (k: number) => L(Math.round((sh.radiusBase + r * k) * 10) / 10);
    v['--fx-rr'] = `${f(8)} ${f(3)} ${f(6)} ${f(4)} / ${f(4)} ${f(7)} ${f(3)} ${f(8)}`;
  }
  if (sh.layered && e.misAngle) v['--fx-mrot'] = `${e.misAngle}deg`;
  if (!sh.layered && !sh.fill) {
    // line styles: misregistration prints a second, off-register copy of the word
    if (e.misX || e.misY)
      tshadow.push(
        `${L(e.misX)} ${L(e.misY)} 0 ${withAlpha(colour, Math.max(0.35, e.intensity * 0.6))}`,
      );
  }
  if (!sh.bleed && e.bleed > 0)
    tshadow.push(`0 0 ${L(Math.round(e.bleed * 50) / 10)} ${withAlpha(colour, 0.85)}`);
  if (tshadow.length) v['--fx-tshadow'] = tshadow.join(', ');
  const reach = L(Math.round(Math.abs(e.misX) * 10) / 10);
  if (sh.layered && !sh.riso) {
    v['--fx-mx'] = L(e.misX);
    v['--fx-my'] = L(e.misY);
    if (e.tidy && !sh.bleed) v['--fx-room-x'] = reach;
  } else if (sh.riso && e.tidy) {
    // the ink layer hangs past the word by the misregistration: make room for whatever goes past its own 0.14em
    v['--fx-room-x'] = `max(0px, calc(${reach} - 0.14em))`;
  }
  if (e.tidy && (e.jitter || e.skew)) {
    // a turned or slanted word leans into its neighbours by half its height times the angle: give it that room
    const rad = Math.PI / 180;
    const lean = (0.6 + e.padY) * (Math.sin(e.jitter * rad) + Math.tan(Math.abs(e.skew) * rad));
    v['--fx-room-em'] = String(Math.round(lean * 1000) / 1000);
  }
  const blendMode = e.blend === 'auto' ? undefined : e.blend;
  if (blendMode) {
    if (sh.layered) v['--fx-lbm'] = blendMode;
    else v['--fx-bm'] = blendMode;
  } else if (sh.layered && e.overprint) v['--fx-lbm'] = ctx.blend;
  return v;
}

/** The ghost's opacity: what the slider says, held up to a floor where the colour would otherwise vanish into the paper. */
export function ghostOpacity(colour: string, wanted: number, ground: string): number {
  const lo = FX_RANGE.ghostOpacity[0];
  let floor: number = lo;
  try {
    while (floor < 1 && contrast(fillOnGround(colour, floor, ground), ground) < GHOST_MIN_CONTRAST)
      floor = Math.min(1, Math.round((floor + 0.05) * 100) / 100);
  } catch {
    floor = lo;
  }
  return Math.max(wanted, floor);
}

/** The CSS variables that depend only on the effect and the ground, shared by every mark (memoised: 3,000 marks). */
function effectVars(
  effect: MarkEffect,
  ctx: RenderContext,
  emBase?: number,
): Record<string, string> {
  const key = `${JSON.stringify(effect)}|${ctx.ground}|${ctx.blend}|${emBase ?? ''}`;
  const L = (n: number) => pxLength(n, emBase);
  const hit = varsCache.get(key);
  if (hit) return hit;
  const colour = effect.color;
  const fill = FILL_STYLES.includes(effect.style);
  const layered = usesLayer(effect);
  const v = drawVars(effect, ctx, emBase, {
    fill,
    layered,
    radiusBase: effect.style === 'rounded' ? effect.radius : effect.style === 'ink_bleed' ? 3 : 1,
    riso: effect.style === 'riso_overprint',
    bleed: effect.style === 'ink_bleed',
  });
  const blendMode = effect.blend === 'auto' ? undefined : effect.blend;
  switch (effect.style) {
    case 'underline':
      v['--fx-line'] = withAlpha(colour, effect.intensity);
      v['--fx-thick'] = L(effect.thickness);
      v['--fx-off'] = L(effect.offset);
      break;
    case 'block':
    case 'rounded': {
      const f = legibleFill(colour, effect.intensity, ctx);
      v['--fx-fill'] = withAlpha(colour, f.alpha);
      v['--fx-ink'] = f.ink;
      v['--fx-radius'] = effect.style === 'rounded' ? L(effect.radius) : L(2);
      break;
    }
    case 'riso_overprint': {
      const f = legibleFill(colour, effect.intensity, ctx, ctx.blend);
      v['--fx-fill'] = withAlpha(colour, f.alpha);
      v['--fx-ink'] = f.ink;
      v['--fx-dx'] = L(effect.misX);
      v['--fx-dy'] = L(effect.misY);
      v['--fx-blend'] = blendMode ?? ctx.blend;
      break;
    }
    case 'ink_bleed': {
      const f = legibleFill(colour, effect.intensity, ctx);
      v['--fx-fill'] = withAlpha(colour, f.alpha);
      v['--fx-ink'] = f.ink;
      if (effect.bleed > 0) v['--fx-filter'] = `url(#fx-bleed-${bleedLevel(effect.bleed)})`;
      break;
    }
    case 'cite_sup':
    case 'cite_sub':
      v['--fx-line'] = withAlpha(colour, effect.intensity);
      v['--fx-cite'] = colour;
      break;
    case 'strike_ghost':
      // the ghost is the full colour at the slider's opacity (held to a floor so it never disappears)
      v['--fx-cite'] = colour;
      v['--fx-ghost'] = invisible(colour)
        ? String(effect.ghostOpacity)
        : String(ghostOpacity(colour, effect.ghostOpacity, ctx.ground));
      break;
    case 'marginal_tick':
      v['--fx-line'] = withAlpha(colour, effect.intensity);
      v['--fx-thick'] = L(effect.thickness);
      break;
  }
  if (varsCache.size > 200) varsCache.clear();
  varsCache.set(key, v);
  return v;
}

export function markParts(
  mark: MarkLike,
  effect: MarkEffect,
  ctx: RenderContext,
  emBase?: number,
): MarkParts {
  let vars = effectVars(effect, ctx, emBase);
  let className = `fx-mark fx-mark--${effect.style}`;
  if (usesLayer(effect)) className += ' fx-mark--layer';
  if (effect.overprint && FILL_STYLES.includes(effect.style)) className += ' fx-mark--over';
  if (usesTransform(effect)) {
    className += ' fx-mark--xf';
    vars = { ...vars, ...transformVars(mark.index, effect, emBase) };
  }
  const parts: MarkParts = {
    className,
    vars,
    data: {
      'data-mark-index': String(mark.index),
      'data-original': mark.original,
    },
  };
  switch (effect.style) {
    case 'cite_sup':
    case 'cite_sub':
      parts.cite = { text: String(mark.index + 1), sub: effect.style === 'cite_sub' };
      if (effect.citations === 'margin') parts.margin = String(mark.index + 1);
      break;
    case 'strike_ghost':
      parts.ghost = mark.original;
      break;
    case 'marginal_tick':
      parts.tick = true;
      break;
    default:
      break;
  }
  return parts;
}

/** The per-word wobble and turn (the nth highlight always moves the same amount). */
function transformVars(n: number, e: DrawEffect, emBase?: number): Record<string, string> {
  return {
    '--fx-wob': pxLength(Math.round(seeded(n, 1) * e.wobble * 100) / 100, emBase),
    '--fx-jit': `${Math.round(seeded(n, 2) * e.jitter * 100) / 100}deg`,
  };
}

export type PassageKind = 'hover' | 'lemma' | 'pattern' | 'source' | 'trail' | 'focus';
/** The kinds a theme can draw (focus is the one-off pulse after a click, not a look of its own). */
export const PASSAGE_KINDS: readonly PassageKind[] = [
  'source',
  'hover',
  'lemma',
  'pattern',
  'trail',
];
/** The kinds a theme draws: the trail kind only exists in the trail theme. */
export function passageKindsFor(theme: PassageEffect['theme']): readonly PassageKind[] {
  return theme === 'trail' ? PASSAGE_KINDS : PASSAGE_KINDS.filter((k) => k !== 'trail');
}
export interface PassageHighlight {
  start: number;
  end: number;
  kind: PassageKind;
  /** Citation index (source words). */
  index?: number;
  /** 0 is the newest (trail words). */
  age?: number;
}

export interface PassageParts {
  className: string;
  vars: Record<string, string>;
  /** Superscript number after the word (margin_index theme). */
  cite?: string;
}

/** How a passage highlight is drawn: a fill, a line under the word, a box around it, or the click pulse. */
export function passageShape(
  theme: PassageEffect['theme'],
  kind: PassageKind,
): 'fill' | 'line' | 'outline' | 'focus' {
  if (kind === 'focus') return 'focus';
  if (theme === 'outline') return 'outline';
  if (kind === 'source') return theme === 'margin_index' ? 'fill' : 'line';
  return 'fill';
}

const passVarsCache = new Map<string, Record<string, string>>();

/** The shared drawing variables of a passage highlight, memoised like the marks' (hundreds of highlights per card). */
function passageDrawVars(
  effect: PassageEffect,
  ctx: RenderContext,
  emBase: number | undefined,
  shape: 'fill' | 'line' | 'outline',
): Record<string, string> {
  const key = `${JSON.stringify(effect)}|${ctx.ground}|${ctx.blend}|${emBase ?? ''}|${shape}`;
  const hit = passVarsCache.get(key);
  if (hit) return hit;
  const fill = shape === 'fill';
  const v = drawVars(effect, ctx, emBase, {
    fill,
    layered: fill && needsLayer(effect),
    radiusBase: 3,
  });
  if (passVarsCache.size > 200) passVarsCache.clear();
  passVarsCache.set(key, v);
  return v;
}

export function passageParts(
  h: PassageHighlight,
  effect: PassageEffect,
  ctx: RenderContext,
  emBase?: number,
): PassageParts {
  const colour = effect.color;
  const parts: PassageParts = { className: `fx-pass fx-pass--${h.kind}`, vars: {} };
  const v = parts.vars;
  v['--fx-pcolor'] = colour;
  if (effect.theme === 'outline') v['--fx-pthick'] = pxLength(effect.thickness, emBase);
  let alpha = effect.intensity;
  if (h.kind === 'trail') {
    const age = h.age ?? 0;
    alpha = effect.intensity * Math.max(0.12, 1 - age / Math.max(1, effect.trail));
  } else if (h.kind === 'hover') {
    alpha = effect.intensity * 0.7;
  } else if (h.kind === 'lemma' || h.kind === 'pattern') {
    alpha = effect.intensity * 0.9;
  }
  parts.className += ` fx-pass-theme--${effect.theme}`;
  const f = legibleFill(colour, alpha, ctx);
  v['--fx-pfill'] = withAlpha(colour, f.alpha);
  v['--fx-pink'] = f.ink;
  // lines and outlines follow the passage opacity too (a trail word also fades with its age)
  v['--fx-pline'] = withAlpha(colour, h.kind === 'trail' ? alpha : effect.intensity);
  const shape = passageShape(effect.theme, h.kind);
  if (shape !== 'focus') {
    Object.assign(v, passageDrawVars(effect, ctx, emBase, shape));
    if (shape === 'fill') {
      v['--fx-fill'] = v['--fx-pfill'];
      if (needsLayer(effect)) {
        parts.className += ' fx-pass--layer';
        if (effect.overprint) parts.className += ' fx-pass--over';
      }
    }
    if (usesTransform(effect)) {
      parts.className += ' fx-pass--xf';
      Object.assign(v, transformVars(h.index ?? h.start, effect, emBase));
    }
  }
  if (effect.theme === 'margin_index' && h.kind === 'source' && h.index !== undefined) {
    parts.cite = String(h.index + 1);
  }
  return parts;
}
