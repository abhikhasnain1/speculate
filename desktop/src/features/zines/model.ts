// The zine v2 (freeform) model as the engine stores it (docs/domain-spec.md, S2.3), plus pure
// helpers. Boxes are fractions of the page trim, origin top-left; text sizes are in "u" (1% of the page width).

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type InkColour = { ink: string; tint: number };
export type Colour = string | InkColour;

export interface DeltaRun {
  start: number;
  end: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: Colour | null;
  highlight?: Colour | null;
  case?: 'upper' | 'lower' | null;
  size_step?: number;
  /** An exact word size, as a multiple of the frame's own size (1.1667 is 1.1667 x). Wins over `size_step`. */
  size_mult?: number;
  font?: 'serif' | 'sans' | 'display' | 'mono' | null;
}
export interface Delta {
  text: string;
  runs: DeltaRun[];
}
export interface BlockFormat {
  font?: 'serif' | 'sans' | 'display' | 'mono';
  size?: number;
  leading?: number;
  tracking?: number;
  align?: 'left' | 'center' | 'right' | 'justify';
  color?: Colour;
  effects?: {
    preset?: string | null;
    marks?: Record<string, unknown>;
    passages?: Record<string, unknown>;
    text?: Record<string, unknown>;
  };
}

interface FrameBase {
  id: string;
  box: Box;
  rotation: number;
  z: number;
  locked: boolean;
  hidden: boolean;
  opacity: number;
  name: string;
  group: string | null;
}
export interface TextOptions {
  fit: 'auto' | 'fixed';
  size: number;
  min_size: number | null;
  max_size: number | null;
  valign: 'top' | 'middle' | 'bottom';
  padding: number;
  columns: 1 | 2;
  fill: Colour | null;
  stroke: Colour | null;
  stroke_w: number;
  radius: number;
  block: BlockFormat;
  overflow: boolean;
  effects: Record<string, unknown>;
}
export interface TextFrame extends FrameBase, TextOptions {
  type: 'text';
  delta: Delta;
}
export interface CompositionFrame extends FrameBase, TextOptions {
  type: 'composition';
  variant_id: string | null;
  revision: number | null;
  page: number;
  show_marks: boolean;
  show_title: boolean;
  /** The author(s) of the poem's source text, under the title. Off in zines made before it existed. */
  show_author: boolean;
  /** The title of the source text. */
  show_source: boolean;
  replaced_words: boolean;
  /** What the frame shows: the composition itself, or what happened in it (its context). */
  shows: 'composition' | 'context';
  /** The context view the frame shows while shows is 'context'. */
  context_view: ContextView;
  /** Which parts of a Context row it draws while it shows its context (what is not set uses the defaults). */
  context_display?: Partial<ContextParts>;
}
/** The part switches of a Context row: the replaced word, its strike, the arrow, the new word, source, labels, notes. */
export type ContextParts = Pick<
  CompContextFrame,
  | 'show_number'
  | 'show_original'
  | 'strike_original'
  | 'show_arrow'
  | 'show_replacement'
  | 'show_source'
  | 'show_label'
  | 'show_meta'
>;
/** How a Context frame tells what happened in a composition. */
export type ContextView = 'replaced' | 'sentences' | 'passages';
export const CONTEXT_VIEWS: readonly { id: ContextView; label: string; hint: string }[] = [
  { id: 'replaced', label: 'Replaced words', hint: 'Number, original to replacement, and source.' },
  {
    id: 'sentences',
    label: 'Sentence by sentence',
    hint: 'Each sentence with its numbers and words.',
  },
  { id: 'passages', label: 'Source passages', hint: 'The passages, tracked words highlighted.' },
];
/** The look of a part. Sizes are in em of the frame's text. Only the number badge uses the whole box. */
export interface PartStyle {
  color?: Colour;
  bg?: Colour;
  size?: number;
  bold?: boolean;
  italic?: boolean;
  border_w?: number;
  border_style?: 'none' | 'solid' | 'dashed' | 'dotted' | 'double';
  border_color?: Colour;
  radius?: number;
  padding?: number;
  shadow?: boolean;
}

/** A frame that tells what happened in one composition frame (the "Context" of the palette). */
export interface CompContextFrame extends FrameBase, TextOptions {
  type: 'comp_context';
  /** Id of the composition frame it describes, on any page of the zine; null until one is chosen. */
  composition_id: string | null;
  view: ContextView;
  /** Beside its composition (same page, or the facing page), line each row up with its words. */
  align: boolean;
  /** One replaced word per row, a sentence's words per row, or a stanza's. */
  grouping: 'word' | 'sentence' | 'paragraph';
  /** The number of each word: on when the composition prints citation numbers ("auto"), or always, or never. */
  show_number: boolean | 'auto';
  show_original: boolean;
  /** Draw the replaced word struck through. */
  strike_original: boolean;
  show_arrow: boolean;
  show_replacement: boolean;
  show_source: boolean;
  show_label: boolean;
  /** The frame's own meta line (the passages view's "1 word, source" line). */
  show_meta: boolean;
  /** What each part looks like, over the composition's own style (colour, size, weight, the number badge's box). */
  part_styles: Partial<
    Record<'number' | 'original' | 'arrow' | 'replacement' | 'source' | 'label', PartStyle>
  >;
}
export interface ContextFrame extends FrameBase, TextOptions {
  type: 'context';
  group_id: string | null;
  members: 'all' | string[];
  limit: number | null;
  show_scores: boolean;
  show_pages: boolean;
  show_source: boolean;
  show_credits: boolean;
  variant_id: string | null;
  revision: number | null;
}
export type ImageFilter = string; // none | mono | riso:<ink> | duotone:<a>,<b>
export interface ImageFrame extends FrameBase {
  type: 'image';
  asset_id: string | null;
  fit: 'cover' | 'contain' | 'crop';
  crop: Box | null;
  focal: { x: number; y: number };
  radius: number;
  stroke: Colour | null;
  stroke_w: number;
  filter: ImageFilter;
}
export interface ShapeFrame extends FrameBase {
  type: 'shape';
  kind: 'rect' | 'ellipse' | 'line';
  fill: Colour | null;
  stroke: Colour | null;
  stroke_w: number;
}
export type Frame =
  TextFrame | CompositionFrame | ContextFrame | CompContextFrame | ImageFrame | ShapeFrame;
export type TextLike = TextFrame | CompositionFrame | ContextFrame | CompContextFrame;

export interface Background {
  color: Colour | null;
  asset_id: string | null;
  fit: 'cover' | 'contain';
}
export interface Page {
  id: string;
  origin: string | null;
  background: Background;
  frames: Frame[];
  guides: { x: number[]; y: number[] };
}
export interface RisoSettings {
  enabled: boolean;
  inks: string[];
  paper: string;
}
export interface RisoInkInfo {
  id: string;
  name: string;
  hex: string;
  approx: boolean;
}
export interface RisoReport {
  changed: { page_index: number; frame_id?: string; path: string; from: unknown; to: unknown }[];
  changed_count: number;
  colour_count: number;
  inks: string[];
  paper: string;
}

export type ZineFormat = 'mini8' | 'two_sheet16' | 'reader';
export interface ZineV2 {
  id: string;
  title: string;
  description: string;
  format: ZineFormat;
  page_size: string;
  custom_mm: { w_mm: number; h_mm: number } | null;
  revision: number;
  version: number;
  riso: RisoSettings;
  created_at: string;
  updated_at: string;
  page_count: number;
  export_count: number;
  finished_size_mm: { w_mm: number; h_mm: number } | null;
  pages?: Page[];
  references?: unknown[];
}

export const FRAME_LABEL: Record<Frame['type'], string> = {
  text: 'Text',
  composition: 'Composition',
  context: 'Paragraph group',
  comp_context: 'Context',
  image: 'Image',
  shape: 'Shape',
};

export const MIN_BOX = 0.03;
export const BLEED = 0.05;
export const MAX_FRAMES = 40;
export const DEFAULT_PAPER = '#F7F3EA';
export const MAX_INKS = 3;

export const FINISHED_MM: Record<string, [number, number]> = {
  A7: [74, 105],
  A6: [105, 148],
  A5: [148, 210],
  half_letter: [139.7, 215.9],
};
export const PAPER_MM: Record<string, [number, number]> = {
  A4: [297, 210],
  Letter: [279.4, 215.9],
  A3: [420, 297],
  Tabloid: [431.8, 279.4],
};

let counter = 0;
export function newId(prefix: string): string {
  counter += 1;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${rand}`;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
export function round(v: number, places = 4): number {
  const f = 10 ** places;
  return Math.round(v * f) / f;
}

export function isInk(c: unknown): c is InkColour {
  return typeof c === 'object' && c !== null && 'ink' in c && 'tint' in c;
}

export function isTextLike(f: Frame): f is TextLike {
  return (
    f.type === 'text' ||
    f.type === 'composition' ||
    f.type === 'context' ||
    f.type === 'comp_context'
  );
}

/** Frames in drawing order (ascending z, stable). */
export function byZ<T extends { z: number }>(frames: readonly T[]): T[] {
  return frames
    .map((f, i) => [f, i] as const)
    .sort((a, b) => a[0].z - b[0].z || a[1] - b[1])
    .map((x) => x[0]);
}

/** Renumber z to 0..n-1 in current drawing order (what the engine does on every save). */
export function normaliseZ(frames: readonly Frame[]): Frame[] {
  const order = byZ(frames);
  const zOf = new Map(order.map((f, i) => [f.id, i]));
  return frames.map((f) => (f.z === zOf.get(f.id) ? f : { ...f, z: zOf.get(f.id) ?? f.z }));
}

/** Finished page size in mm for any zine (reader size, or the panel on the sheet for imposed formats). */
export function finishedSize(
  z: Pick<ZineV2, 'format' | 'page_size' | 'custom_mm' | 'finished_size_mm'>,
): {
  w: number;
  h: number;
} {
  if (z.finished_size_mm) return { w: z.finished_size_mm.w_mm, h: z.finished_size_mm.h_mm };
  if (z.format === 'reader') {
    if (z.page_size === 'custom' && z.custom_mm)
      return { w: z.custom_mm.w_mm, h: z.custom_mm.h_mm };
    const [w, h] = FINISHED_MM[z.page_size] ?? FINISHED_MM.A6!;
    return { w, h };
  }
  const [pw, ph] =
    z.page_size === 'custom' && z.custom_mm
      ? [Math.max(z.custom_mm.w_mm, z.custom_mm.h_mm), Math.min(z.custom_mm.w_mm, z.custom_mm.h_mm)]
      : (PAPER_MM[z.page_size] ?? PAPER_MM.A4!);
  const margin = Math.min(16, Math.max(9, 0.05 * ph));
  return { w: round((pw - 2 * margin) / 4, 2), h: round((ph - 2 * margin) / 2, 2) };
}

export function boxToMm(b: Box, page: { w: number; h: number }): Box {
  return { x: b.x * page.w, y: b.y * page.h, w: b.w * page.w, h: b.h * page.h };
}
export function boxFromMm(b: Box, page: { w: number; h: number }): Box {
  return {
    x: round(b.x / page.w),
    y: round(b.y / page.h),
    w: round(b.w / page.w),
    h: round(b.h / page.h),
  };
}
/** Keep a box inside the engine's rules (>= 3 % each way, bleed at most 5 %). Lines may be thin. */
export function legalBox(b: Box, thin = false): Box {
  const minW = thin && b.w < b.h ? 0 : MIN_BOX;
  const minH = thin && b.h < b.w ? 0 : MIN_BOX;
  const w = clamp(b.w, minW, 1 + 2 * BLEED);
  const h = clamp(b.h, minH, 1 + 2 * BLEED);
  const x = clamp(b.x, -BLEED, 1 + BLEED - w);
  const y = clamp(b.y, -BLEED, 1 + BLEED - h);
  return { x: round(x), y: round(y), w: round(w), h: round(h) };
}

/** u (1 % of the page width) to typographic points on a page of `pageW` mm. */
export function uToPt(u: number, pageW: number): number {
  return (u * pageW * 72) / 2540;
}
export function ptToU(pt: number, pageW: number): number {
  return (pt * 2540) / (72 * pageW);
}

export function mmLabel(v: number): string {
  const r = Math.round(v * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

/** "Page 74 × 105 mm · prints on A4 · 8 pages" */
export function plainSize(
  z: Pick<ZineV2, 'format' | 'page_size' | 'custom_mm' | 'finished_size_mm' | 'page_count'>,
): string {
  const { w, h } = finishedSize(z);
  const size = `Page ${mmLabel(w)} × ${mmLabel(h)} mm`;
  const pages = `${z.page_count} page${z.page_count === 1 ? '' : 's'}`;
  if (z.format === 'reader') return `${size} · single pages for screens and printers · ${pages}`;
  const paper =
    z.page_size === 'custom' && z.custom_mm
      ? `${mmLabel(z.custom_mm.w_mm)} × ${mmLabel(z.custom_mm.h_mm)} mm paper`
      : z.page_size === 'Letter'
        ? 'Letter'
        : z.page_size;
  return `${size} · prints on ${paper} · ${pages}`;
}

export function formatLabel(f: ZineFormat): string {
  return f === 'mini8'
    ? '8-page mini zine'
    : f === 'two_sheet16'
      ? '16-page booklet'
      : 'Reader PDF';
}

export function blankPage(id?: string): Page {
  return {
    id: id ?? newId('pg'),
    origin: 'blank',
    background: { color: null, asset_id: null, fit: 'cover' },
    frames: [],
    guides: { x: [], y: [] },
  };
}

/** A text frame with nothing typed in it (a box left behind after Escape) prints nothing, so it is not content. */
function isBlankText(f: Frame): boolean {
  return f.type === 'text' && !f.delta.text.trim();
}

export function isEmptyPage(p: Page): boolean {
  return (
    p.frames.filter((f) => !f.hidden && !isBlankText(f)).length === 0 &&
    !p.background.asset_id &&
    !p.background.color
  );
}

/** Frame defaults, used by the tools. */
export function newTextFrame(box: Box, text = ''): TextFrame {
  return {
    id: newId('f'),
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
    fit: 'auto',
    size: 3.4,
    min_size: null,
    max_size: null,
    valign: 'top',
    padding: 0,
    columns: 1,
    fill: null,
    stroke: null,
    stroke_w: 0,
    radius: 0,
    block: {},
    overflow: false,
    effects: {},
  };
}
export function newImageFrame(box: Box, assetId: string | null): ImageFrame {
  return {
    id: newId('f'),
    type: 'image',
    box,
    rotation: 0,
    z: 0,
    locked: false,
    hidden: false,
    opacity: 1,
    name: 'Image',
    group: null,
    asset_id: assetId,
    fit: 'cover',
    crop: null,
    focal: { x: 0.5, y: 0.5 },
    radius: 0,
    stroke: null,
    stroke_w: 0,
    filter: 'none',
  };
}
export function newShapeFrame(box: Box, kind: ShapeFrame['kind'], colour: Colour): ShapeFrame {
  return {
    id: newId('f'),
    type: 'shape',
    box,
    rotation: 0,
    z: 0,
    locked: false,
    hidden: false,
    opacity: 1,
    name: kind === 'rect' ? 'Rectangle' : kind === 'ellipse' ? 'Ellipse' : 'Line',
    group: null,
    kind,
    fill: kind === 'line' ? null : colour,
    stroke: kind === 'line' ? colour : null,
    stroke_w: kind === 'line' ? 0.8 : 0,
  };
}
/** Text options without the `delta` a text frame carries: the engine refuses it on composition and context frames. */
function textOptions(box: Box): TextOptions {
  const { delta: _delta, ...options } = newTextFrame(box);
  void _delta;
  return options;
}
export function newCompositionFrame(box: Box): CompositionFrame {
  return {
    ...textOptions(box),
    id: newId('f'),
    type: 'composition',
    box,
    rotation: 0,
    z: 0,
    locked: false,
    hidden: false,
    opacity: 1,
    name: 'Composition',
    group: null,
    fit: 'fixed',
    variant_id: null,
    revision: null,
    page: 0,
    show_marks: true,
    show_title: true,
    show_author: true,
    show_source: false,
    replaced_words: false,
    shows: 'composition',
    context_view: 'replaced',
  };
}
export function newContextFrame(box: Box): ContextFrame {
  return {
    ...textOptions(box),
    id: newId('f'),
    type: 'context',
    box,
    rotation: 0,
    z: 0,
    locked: false,
    hidden: false,
    opacity: 1,
    name: 'Paragraph group',
    group: null,
    fit: 'fixed',
    size: 2.95,
    group_id: null,
    members: 'all',
    limit: null,
    show_scores: true,
    show_pages: true,
    show_source: true,
    show_credits: true,
    variant_id: null,
    revision: null,
  };
}
export function newCompContextFrame(
  box: Box,
  compositionId: string | null = null,
  view: ContextView = 'replaced',
): CompContextFrame {
  return {
    ...textOptions(box),
    id: newId('f'),
    type: 'comp_context',
    box,
    rotation: 0,
    z: 0,
    locked: false,
    hidden: false,
    opacity: 1,
    name: 'Context',
    group: null,
    fit: 'fixed',
    size: 2.9,
    composition_id: compositionId,
    view,
    align: true,
    grouping: 'sentence',
    show_number: 'auto',
    show_original: true,
    strike_original: false,
    show_arrow: false,
    show_replacement: false,
    show_source: false,
    show_label: false,
    show_meta: true,
    part_styles: {},
  };
}

/** The name a paragraph-group frame got before the Context frame existed: it is renamed, a custom name is kept. */
const LEGACY_GROUP_NAME = 'Context';

/**
 * Bring a frame saved by an earlier version up to the current model, without losing anything:
 * paragraph-group frames named after the old "Context" category are renamed, compositions gain the show-context switch,
 * and a Context frame missing a field gets its default. Returns the same object when nothing changes.
 */
export function migrateFrame(f: Frame): Frame {
  if (f.type === 'context' && f.name === LEGACY_GROUP_NAME)
    return { ...f, name: 'Paragraph group' };
  if (f.type === 'composition' && (f.shows === undefined || f.context_view === undefined))
    return { ...f, shows: f.shows ?? 'composition', context_view: f.context_view ?? 'replaced' };
  if (
    f.type === 'comp_context' &&
    (f.view === undefined || f.align === undefined || f.grouping === undefined)
  ) {
    // the "sentence by sentence" view is the replaced-words view grouped by sentence, with its labels
    const sentences = f.view === 'sentences';
    return {
      ...f,
      composition_id: f.composition_id ?? null,
      view: sentences || f.view === undefined ? 'replaced' : f.view,
      align: f.align ?? true,
      grouping: f.grouping ?? 'sentence',
      show_number: f.show_number ?? 'auto',
      show_original: f.show_original ?? true,
      strike_original: f.strike_original ?? false,
      show_arrow: f.show_arrow ?? false,
      show_replacement: f.show_replacement ?? false,
      show_source: f.show_source ?? false,
      show_label: f.show_label ?? sentences,
      show_meta: f.show_meta ?? true,
      part_styles: f.part_styles ?? {},
    };
  }
  return f;
}
/** `migrateFrame` over every page; the same array when nothing changed (so loading a current zine is free). */
export function migratePages(pages: Page[]): Page[] {
  let changed = false;
  const out = pages.map((p) => {
    const frames = p.frames.map(migrateFrame);
    if (frames.every((f, i) => f === p.frames[i])) return p;
    changed = true;
    return { ...p, frames };
  });
  return changed ? out : pages;
}
