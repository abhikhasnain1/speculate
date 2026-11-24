// Port of engine layouts.py (house slot geometry and layout expansion), used by the mock engine and tests. The engine is
// authoritative at runtime (GET /v2/zines/layouts); this keeps the mock and the unit tests honest about the numbers.
import type { Box, Frame, ImageFrame, Page, TextFrame } from './model';
import {
  blankPage,
  newCompContextFrame,
  newCompositionFrame,
  newContextFrame,
  newImageFrame,
  newTextFrame,
} from './model';

export const HOUSE = {
  margins: { top: 9, bottom: 10, left: 8, right: 8 },
  imageShare: 0.46,
  body: 3.4,
  coverTitle: 8.6,
  coverSubtitle: 4.0,
  passage: 2.95,
};

export class Slots {
  readonly u: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  constructor(
    readonly W: number,
    readonly H: number,
  ) {
    this.u = W / 100;
    const m = HOUSE.margins;
    this.left = m.left * this.u;
    this.right = W - m.right * this.u;
    this.top = H - m.top * this.u;
    this.bottom = m.bottom * this.u;
  }
  get contentW() {
    return this.right - this.left;
  }
  get contentH() {
    return this.top - this.bottom;
  }
  box(x: number, yTop: number, w: number, h: number): Box {
    return { x: x / this.W, y: (this.H - yTop) / this.H, w: w / this.W, h: h / this.H };
  }
  content(): Box {
    return this.box(this.left, this.top, this.contentW, this.contentH);
  }
  textImage(nText: number, hasImage: boolean, order: readonly string[]): Box[] {
    const gap = 2.5 * this.u;
    const gaps = Math.max(0, order.length - 1);
    const imageH = hasImage ? (nText ? HOUSE.imageShare * this.contentH : this.contentH) : 0;
    const textH = nText ? (this.contentH - gaps * gap - imageH) / nText : 0;
    let y = this.top;
    return order.map((kind) => {
      const h = kind === 'image' ? imageH : textH;
      const b = this.box(this.left, y, this.contentW, h);
      y -= h + gap;
      return b;
    });
  }
  cover(hasImage: boolean): { image?: Box; title: Box; subtitle: Box } {
    let y = this.top;
    const out: { image?: Box; title?: Box; subtitle?: Box } = {};
    if (hasImage) {
      const h = 0.5 * this.contentH;
      out.image = this.box(this.left, y, this.contentW, h);
      y -= h + 4 * this.u;
    } else y -= 0.18 * this.contentH;
    const region = y - this.bottom;
    out.title = this.box(this.left, y, this.contentW, 0.6 * region);
    out.subtitle = this.box(this.left, y - 0.6 * region, this.contentW, 0.4 * region);
    return out as { image?: Box; title: Box; subtitle: Box };
  }
}

export const LAYOUT_IDS = [
  'blank',
  'cover',
  'text',
  'text_image',
  'image_full',
  'composition',
  'paragraph_group',
  'context',
] as const;
export const LAYOUT_DESCRIPTIONS: Record<string, string> = {
  blank: 'An empty page.',
  cover: 'Title, subtitle and an optional picture in the house cover layout.',
  text: 'One text frame filling the content area.',
  text_image: 'Two text frames around a picture (the classic house page).',
  image_full: 'A picture bleeding off all four edges.',
  composition: 'A composition (your edited text) in the content area.',
  paragraph_group: "A paragraph group's passages in the content area.",
  context: 'A composition with its Context beside it, each sentence level with its replaced words.',
};
/** The names a person knows the layouts by (the ids are the engine's). */
export const LAYOUT_NAMES: Record<string, string> = {
  blank: 'Blank',
  cover: 'Cover',
  text: 'Text',
  text_image: 'Text and picture',
  image_full: 'Full picture',
  composition: 'Composition',
  paragraph_group: 'Paragraph group',
  context: 'Composition and context',
};
function sentenceCase(s: string): string {
  return s ? s[0]!.toUpperCase() + s.slice(1) : s;
}
export function layoutName(id: string): string {
  return LAYOUT_NAMES[id] ?? sentenceCase(id.replace(/_/g, ' '));
}
const PARAMS: Record<string, string[]> = {
  cover: ['title', 'subtitle', 'asset_id'],
  text_image: ['asset_id'],
  image_full: ['asset_id'],
  composition: ['variant_id', 'revision', 'page'],
  context: ['variant_id', 'revision', 'page'],
  paragraph_group: ['group_id', 'variant_id', 'revision'],
};

export type LayoutParams = Record<string, unknown>;

export function expandLayout(
  layout: string,
  w: number,
  h: number,
  params: LayoutParams = {},
  makeId: (p: string) => string = (p) => `${p}_${Math.random().toString(36).slice(2, 8)}`,
): Frame[] {
  const s = new Slots(w, h);
  const named = <T extends Frame>(f: T, name: string): T => ({ ...f, name });
  const asset = (params.asset_id as string | undefined) ?? null;
  switch (layout) {
    case 'blank':
      return [];
    case 'text':
      return [named({ ...newTextFrame(s.content()), id: makeId('text') }, 'Text')];
    case 'image_full':
      return [
        named(
          { ...newImageFrame({ x: 0, y: 0, w: 1, h: 1 }, asset), id: makeId('image') },
          'Image',
        ),
      ];
    case 'composition':
      return [
        named(
          {
            ...newCompositionFrame(s.content()),
            id: makeId('comp'),
            ...(params.variant_id ? { variant_id: params.variant_id as string } : {}),
            ...(typeof params.revision === 'number' ? { revision: params.revision } : {}),
            ...(typeof params.page === 'number' ? { page: params.page } : {}),
          },
          'Composition',
        ),
      ];
    case 'context': {
      const c = s.content();
      const gap = 0.03;
      const compW = Math.round((c.w - gap) * 0.6 * 1e6) / 1e6;
      const compId = makeId('comp');
      const comp = named(
        {
          ...newCompositionFrame({ ...c, w: compW }),
          id: compId,
          ...(params.variant_id ? { variant_id: params.variant_id as string } : {}),
          ...(typeof params.revision === 'number' ? { revision: params.revision } : {}),
          ...(typeof params.page === 'number' ? { page: params.page } : {}),
        },
        'Composition',
      );
      const ctx = named(
        {
          ...newCompContextFrame(
            {
              ...c,
              x: Math.round((c.x + compW + gap) * 1e6) / 1e6,
              w: Math.round((c.w - compW - gap) * 1e6) / 1e6,
            },
            compId,
          ),
          // it starts in its composition's text size
          size: comp.size,
          id: makeId('ctx'),
        },
        'Context',
      );
      return [comp, ctx];
    }
    case 'paragraph_group':
      return [
        named(
          {
            ...newContextFrame(s.content()),
            id: makeId('ctx'),
            ...(params.group_id ? { group_id: params.group_id as string } : {}),
            ...(params.variant_id ? { variant_id: params.variant_id as string } : {}),
            ...(typeof params.revision === 'number' ? { revision: params.revision } : {}),
          },
          'Paragraph group',
        ),
      ];
    case 'text_image': {
      const b = s.textImage(2, true, ['text', 'image', 'text']);
      return [
        named({ ...newTextFrame(b[0]!), id: makeId('text') }, 'Text 1'),
        named({ ...newImageFrame(b[1]!, asset), id: makeId('image') }, 'Image'),
        named({ ...newTextFrame(b[2]!), id: makeId('text') }, 'Text 2'),
      ];
    }
    case 'cover': {
      const b = s.cover(Boolean(asset));
      const out: Frame[] = [];
      if (asset && b.image)
        out.push(named({ ...newImageFrame(b.image, asset), id: makeId('image') }, 'Cover image'));
      const title = String(params.title ?? '');
      const t: TextFrame = {
        ...newTextFrame(b.title, title),
        id: makeId('title'),
        size: HOUSE.coverTitle,
        delta: { text: title, runs: title ? [{ start: 0, end: title.length, bold: true }] : [] },
      };
      out.push(named(t, 'Title'));
      const sub = String(params.subtitle ?? '');
      out.push(
        named(
          {
            ...newTextFrame(b.subtitle, sub),
            id: makeId('sub'),
            size: HOUSE.coverSubtitle,
            delta: {
              text: sub,
              runs: sub ? [{ start: 0, end: sub.length, color: '#374151' }] : [],
            },
          },
          'Subtitle',
        ),
      );
      return out;
    }
  }
  throw new Error(`unknown layout ${layout}`);
}

export function describeLayouts(w: number, h: number) {
  return LAYOUT_IDS.map((id) => {
    let n = 0;
    return {
      id,
      description: LAYOUT_DESCRIPTIONS[id]!,
      frames: expandLayout(id, w, h, {}, (p) => `${p}_${n++}`),
      params: PARAMS[id] ?? [],
    };
  });
}

export function layoutPage(layout: string, w: number, h: number, params: LayoutParams = {}): Page {
  const frames = expandLayout(layout, w, h, params).map((f, z) => ({ ...f, z }));
  return { ...blankPage(), origin: layout, frames };
}

export type { ImageFrame };
