// Effect model shared by Compose and Zines. Plain data: it is what `format.block.effects.marks/passages` stores.

import type { MarkTheme } from '../../../api/types';

export type MarkStyle =
  | 'underline'
  | 'block'
  | 'rounded'
  | 'cite_sup'
  | 'cite_sub'
  | 'strike_ghost'
  | 'riso_overprint'
  | 'ink_bleed'
  | 'marginal_tick';

export type PassageStyle = 'hover_all' | 'trail' | 'outline' | 'margin_index';
export type CitationPlacement = 'margin' | 'notes' | 'off';
export type BorderStyle = 'none' | 'solid' | 'dashed' | 'dotted' | 'double';
/** "auto" lets the style choose (multiply on a light ground, screen on a dark one). */
export type BlendMode =
  | 'auto'
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'difference'
  | 'soft-light'
  | 'color-burn';
export const BORDER_STYLES: readonly BorderStyle[] = [
  'none',
  'solid',
  'dashed',
  'dotted',
  'double',
];
export const BLEND_MODES: readonly BlendMode[] = [
  'auto',
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'difference',
  'soft-light',
  'color-burn',
];

/** The six styles the engine's `mark_theme` field knows. The three newer ones live in `effects.marks.style` only. */
export const ENGINE_MARK_THEMES: readonly MarkTheme[] = [
  'underline',
  'block',
  'rounded',
  'cite_sup',
  'cite_sub',
  'strike_ghost',
];

export interface MarkEffect extends DrawEffect {
  style: MarkStyle;
  /** Underline thickness / tick width in px. */
  thickness: number;
  /** Underline offset, or overprint misregistration distance, in px. */
  offset: number;
  /** Corner radius in px (rounded block). */
  radius: number;
  /** Opacity of the struck ghost word, 0 to 1. */
  ghostOpacity: number;
  /** Where citation numbers go for cite_sup and cite_sub. */
  citations: CitationPlacement;
}

/** Text settings stored with the effects. Font family, size, kerning (tracking), line spacing and alignment live on the block. */
export interface TextEffect {
  /** Font weight 100 to 900; 0 leaves the block's own weight alone. */
  weight: number;
  /** Space between words, em. The composition default is 0.14. */
  wordSpacing: number;
  /** Space after each paragraph, em. */
  paragraphSpacing: number;
  /** Indent of each paragraph's first line, em. */
  indent: number;
}

/**
 * The drawing fields a mark and a passage highlight share: the box, border and shadow, misregistration, the experimental
 * looks, and "keep tidy". One drawing routine (parts.ts `drawVars`) reads them for both, so a new field is added here once.
 */
export interface DrawEffect {
  /** Any CSS hex colour ("#rrggbb"). */
  color: string;
  /** 0 to 1: opacity of the ink. */
  intensity: number;
  /** Inner padding left and right of the word, em (a passage adds it to its own 1px). */
  padX: number;
  /** Inner padding above and below the word, em. */
  padY: number;
  /** Space outside the highlight, left and right, em. */
  marginX: number;
  /** Space outside the highlight, above and below, em (only matters for line spacing when "Keep text tidy" is on). */
  marginY: number;
  /** Border around the word, px. 0 draws none. */
  borderWidth: number;
  borderStyle: BorderStyle;
  /** Soft drop shadow under the highlight, blur in px. 0 draws none. */
  shadow: number;
  /** Misregistration of the ink layer, px (riso overprint reads these; other fills shift their layer, lines echo). */
  misX: number;
  misY: number;
  /** Misregistration rotation, degrees (only a filled highlight has a layer to turn). */
  misAngle: number;
  /** 0 to 1: how far the ink soaks past its edge. */
  bleed: number;
  /** 0 to 1: speckle in the ink. */
  grain: number;
  /** 0 to 1: how uneven the edge of the fill is. */
  roughness: number;
  /** Baseline wobble, px (each word moves a different amount, up or down). */
  wobble: number;
  /** Slant, degrees. */
  skew: number;
  /** Rotation jitter, degrees (each word turns a different amount). */
  jitter: number;
  blend: BlendMode;
  /** Print the ink over the word (the text shows through) instead of under it. */
  overprint: boolean;
  /** Keep text tidy: surrounding text reflows and line height grows so nothing overlaps. Off lets effects overlap. */
  tidy: boolean;
}

/**
 * The source passages: which words light up and how. The first five fields are what a passage always had; the rest are
 * the same drawing range the changed words have (`DrawEffect`), at neutral defaults so a stored passage effect from before
 * them draws exactly as it did.
 */
export interface PassageEffect extends DrawEffect {
  theme: PassageStyle;
  /** Outline thickness in px. */
  thickness: number;
  /** How many earlier words the trail keeps (it fades with each). */
  trail: number;
}

export interface EffectsConfig {
  preset: string | null;
  marks: MarkEffect;
  passages: PassageEffect;
  text: TextEffect;
}

export interface StyleInfo<T extends string> {
  id: T;
  label: string;
  hint: string;
  /** Which parameter sliders apply. */
  params: readonly ('thickness' | 'offset' | 'radius' | 'ghostOpacity' | 'citations')[];
}

export const MARK_STYLES: readonly StyleInfo<MarkStyle>[] = [
  {
    id: 'underline',
    label: 'Underline',
    hint: 'A line under the word.',
    params: ['thickness', 'offset'],
  },
  { id: 'block', label: 'Block', hint: 'A filled rectangle, text inverted.', params: [] },
  { id: 'rounded', label: 'Rounded block', hint: 'A filled pill.', params: ['radius'] },
  {
    id: 'cite_sup',
    label: 'Superscript citation',
    hint: 'A raised number after the word.',
    params: ['citations'],
  },
  {
    id: 'cite_sub',
    label: 'Subscript citation',
    hint: 'A lowered number after the word.',
    params: ['citations'],
  },
  {
    id: 'strike_ghost',
    label: 'Struck ghost',
    hint: 'The replaced word, struck and faded above.',
    params: ['ghostOpacity'],
  },
  {
    id: 'riso_overprint',
    label: 'Riso overprint',
    hint: 'A second ink printed slightly off register.',
    params: [],
  },
  {
    id: 'ink_bleed',
    label: 'Ink bleed',
    hint: 'A highlight with soaked, uneven edges.',
    params: [],
  },
  {
    id: 'marginal_tick',
    label: 'Marginal tick',
    hint: 'A tick in the margin beside the line.',
    params: ['thickness'],
  },
];

export const PASSAGE_STYLES: readonly StyleInfo<PassageStyle>[] = [
  {
    id: 'hover_all',
    label: 'Highlight all on hover',
    hint: 'Hover a word to light every candidate in the passages.',
    params: [],
  },
  {
    id: 'trail',
    label: 'Trail',
    hint: 'The latest source word glows; earlier ones fade.',
    params: [],
  },
  { id: 'outline', label: 'Outline', hint: 'Source words are boxed.', params: ['thickness'] },
  {
    id: 'margin_index',
    label: 'Margin index',
    hint: 'Source words carry the same number as in the text.',
    params: [],
  },
];

/** The box each style has always had (em). New controls start from these, so old compositions render identically. */
export const STYLE_BOX: Record<
  MarkStyle,
  Pick<MarkEffect, 'padX' | 'padY' | 'marginX' | 'marginY'>
> = {
  underline: { padX: 0.06, padY: 0, marginX: 0.02, marginY: 0 },
  block: { padX: 0.2, padY: 0.04, marginX: 0.04, marginY: 0 },
  rounded: { padX: 0.2, padY: 0.04, marginX: 0.04, marginY: 0 },
  cite_sup: { padX: 0.06, padY: 0, marginX: 0.02, marginY: 0 },
  cite_sub: { padX: 0.06, padY: 0, marginX: 0.02, marginY: 0 },
  strike_ghost: { padX: 0, padY: 0, marginX: 0, marginY: 0 },
  riso_overprint: { padX: 0.12, padY: 0, marginX: 0.04, marginY: 0 },
  ink_bleed: { padX: 0.16, padY: 0, marginX: 0.04, marginY: 0 },
  marginal_tick: { padX: 0, padY: 0, marginX: 0, marginY: 0 },
};

const base: Omit<MarkEffect, 'padX' | 'padY' | 'marginX' | 'marginY'> = {
  style: 'underline',
  color: '#ff48b0',
  intensity: 1,
  thickness: 2,
  offset: 3,
  radius: 6,
  ghostOpacity: 0.55,
  citations: 'margin',
  borderWidth: 0,
  borderStyle: 'solid',
  shadow: 0,
  misX: 0,
  misY: 0,
  misAngle: 0,
  bleed: 0,
  grain: 0,
  roughness: 0,
  wobble: 0,
  skew: 0,
  jitter: 0,
  blend: 'auto',
  overprint: false,
  tidy: true,
};

function mk(style: MarkStyle, over: Partial<MarkEffect> = {}): MarkEffect {
  return { ...base, ...STYLE_BOX[style], style, ...over };
}

export const TEXT_DEFAULTS: TextEffect = {
  weight: 0,
  wordSpacing: 0.14,
  paragraphSpacing: 0,
  indent: 0,
};

/** Per-style defaults (what choosing a style resets its parameters to). */
export const MARK_DEFAULTS: Record<MarkStyle, MarkEffect> = {
  underline: mk('underline'),
  block: mk('block', { intensity: 0.85 }),
  rounded: mk('rounded', { intensity: 0.85, radius: 8 }),
  cite_sup: mk('cite_sup', { color: '#1e40af' }),
  cite_sub: mk('cite_sub', { color: '#166534' }),
  strike_ghost: mk('strike_ghost', { color: '#b91c1c' }),
  riso_overprint: mk('riso_overprint', {
    color: '#ff48b0',
    intensity: 0.8,
    offset: 3,
    misX: 3,
    misY: 1.8,
  }),
  ink_bleed: mk('ink_bleed', { color: '#ffe800', intensity: 0.85, bleed: 0.85 }),
  marginal_tick: mk('marginal_tick', { color: '#ff48b0', thickness: 3 }),
};

/** The drawing fields at "nothing extra": what every highlight had before the full range existed. */
export const DRAW_NEUTRAL: Omit<DrawEffect, 'color' | 'intensity'> = {
  padX: 0,
  padY: 0,
  marginX: 0,
  marginY: 0,
  borderWidth: 0,
  borderStyle: 'solid',
  shadow: 0,
  misX: 0,
  misY: 0,
  misAngle: 0,
  bleed: 0,
  grain: 0,
  roughness: 0,
  wobble: 0,
  skew: 0,
  jitter: 0,
  blend: 'auto',
  overprint: false,
  tidy: true,
};

export const PASSAGE_DEFAULTS: PassageEffect = {
  theme: 'hover_all',
  color: '#0078bf',
  intensity: 0.6,
  thickness: 1.5,
  trail: 5,
  ...DRAW_NEUTRAL,
};

/** Numeric limits of every effect parameter: one table for the drawer's fields and for the resolver. */
export const FX_RANGE = {
  intensity: [0.1, 1],
  thickness: [0.5, 8],
  offset: [-8, 12],
  radius: [0, 24],
  ghostOpacity: [0.1, 1],
  padX: [0, 0.8],
  padY: [0, 0.8],
  marginX: [0, 0.8],
  marginY: [0, 0.8],
  borderWidth: [0, 6],
  shadow: [0, 16],
  misX: [-12, 12],
  misY: [-12, 12],
  misAngle: [-12, 12],
  bleed: [0, 1],
  grain: [0, 1],
  roughness: [0, 1],
  wobble: [0, 6],
  skew: [-20, 20],
  jitter: [0, 8],
  weight: [0, 900],
  wordSpacing: [-0.1, 1],
  paragraphSpacing: [0, 3],
  indent: [0, 4],
  trail: [1, 10],
} as const satisfies Record<string, readonly [number, number]>;

// ---- Shared constants. Each of these used to be written out in two or three files; import them from here.

/** Styles drawn as a filled shape (they take grain, roughness, misregistration of the fill and overprint). */
export const FILL_STYLES: readonly MarkStyle[] = [
  'block',
  'rounded',
  'riso_overprint',
  'ink_bleed',
];
/** The passage themes, in the order the panel lists them. */
export const PASSAGE_THEMES: readonly PassageStyle[] = PASSAGE_STYLES.map((s) => s.id);
/**
 * The line height every composition gets on top of the block's own (a little air between lines). The same number sits in
 * effects.css as `--fx-leading-bump` (a test keeps the two equal).
 */
export const STANDING_LEADING_BUMP = 0.1;
/** The extra room above each line that a struck ghost word needs, as line-height. */
export const GHOST_ROOM = 0.4;
/**
 * The keys of a stored effects object that hold a colour. A riso zine remaps these to its inks (zines/riso.ts, the mock's
 * zine-riso.ts) and the engine converts them too (zines/model2.py `COLOUR_KEYS`; a test keeps that list equal to this).
 * A new colour field of an effect must be named one of these, or a riso zine will not convert it.
 */
export const EFFECT_COLOUR_KEYS: readonly string[] = [
  'color',
  'fill',
  'stroke',
  'highlight',
  'background',
  'bg',
];

/** What a renderer needs to know about one changed word. */
export interface MarkLike {
  start: number;
  end: number;
  original: string;
  current: string;
  /** Stable citation index (order of first change in the variant). */
  index: number;
  pos?: string;
  /** Short source label shown on hover, e.g. "Harbour Letters · #3". */
  source?: string;
  /** The passage the replacement came from: its chunk, its paragraph group and where the word sits in it. */
  chunk_id?: string | null;
  group_id?: string | null;
  chunk_char_start?: number | null;
  chunk_char_end?: number | null;
}

/** What a renderer needs to know about its surroundings. Zines pass the zine's own paper, never the app theme. */
export interface RenderContext {
  /** The ground colour the text sits on, "#rrggbb". */
  ground: string;
  /** Blend used by overprint-style fills: multiply on light ground, screen on dark. */
  blend: 'multiply' | 'screen';
}

export const LIGHT_CONTEXT: RenderContext = { ground: '#ffffff', blend: 'multiply' };
export const NIGHT_CONTEXT: RenderContext = { ground: '#1f1c19', blend: 'screen' };
