// Mock of the engine's /v2/zines endpoints (freeform model v2, the only model the engine has since S9c): pages of
// frames, riso mode, picture derivatives, layouts, page insertion, imposition and the exports list. It reads the mock's
// own variants, groups and texts so references resolve, and mirrors the engine's validation and error codes.
// Version 1 (template) zines, previews and zine export jobs no longer exist here, as in the engine.
import type { MockEngine, MockResponse } from './engine';
import { sha256Hex } from './sha256';
import { extension, isNum, str, type Body } from './util';
import { picture } from './zine-picture';
import { cleanRiso, convertToRiso, scanFree } from './zine-riso';
import { describeLayouts, expandLayout } from '../features/zines/layouts';
import {
  DEFAULT_PAPER,
  FINISHED_MM,
  MAX_INKS,
  PAPER_MM,
  blankPage,
  finishedSize,
  normaliseZ,
} from '../features/zines/model';
import type { Frame, Page, RisoReport, RisoSettings } from '../features/zines/model';
import { geometry, paperSize } from '../features/zines/impose';
import { RISO_CATALOGUE } from '../features/zines/riso';

type J = Record<string, unknown>;
type Custom = { w_mm: number; h_mm: number };
type Format = 'mini8' | 'two_sheet16' | 'reader';

const FORMAT_IDS: readonly Format[] = ['mini8', 'two_sheet16', 'reader'];
const PAGE_COUNT: Record<string, number> = { mini8: 8, two_sheet16: 16 };
const MARK_THEMES = ['underline', 'block', 'rounded', 'cite_sup', 'cite_sub', 'strike_ghost'];
const PASSAGE_THEMES = ['hover_all', 'trail', 'outline', 'margin_index'];
const TYPOGRAPHY = ['compact', 'standard', 'large'];
const LAYOUT_IDS = ['blank', 'cover', 'text', 'text_image', 'image_full', 'composition', 'context'];
const COMMON_KEYS = [
  'id',
  'type',
  'box',
  'rotation',
  'z',
  'locked',
  'hidden',
  'opacity',
  'name',
  'group',
];
const TEXT_KEYS = [
  'fit',
  'size',
  'min_size',
  'max_size',
  'valign',
  'padding',
  'columns',
  'fill',
  'stroke',
  'stroke_w',
  'radius',
  'block',
  'overflow',
  'effects',
];
const GROUPINGS = ['word', 'sentence', 'paragraph'];
const CONTEXT_PARTS = ['number', 'original', 'arrow', 'replacement', 'source', 'label'];
const BORDER_STYLES = ['none', 'solid', 'dashed', 'dotted', 'double'];
const PART_STYLE_KEYS = [
  'color',
  'bg',
  'size',
  'bold',
  'italic',
  'border_w',
  'border_style',
  'border_color',
  'radius',
  'padding',
  'shadow',
];
const PART_FLAGS = [
  'show_number',
  'show_original',
  'strike_original',
  'show_arrow',
  'show_replacement',
  'show_source',
  'show_label',
  'show_meta',
];
/** The part switches' check, shared by a Context frame and a composition's `context_display` (the engine's _part_flag). */
function badPartFlag(name: string, v: unknown): boolean {
  return name === 'show_number' ? v !== 'auto' && typeof v !== 'boolean' : typeof v !== 'boolean';
}
/** The engine's _context_display: the name of the first bad field, or null. */
function badContextDisplay(v: unknown): string | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return 'context_display';
  for (const [k, x] of Object.entries(v)) {
    if (!PART_FLAGS.includes(k) || badPartFlag(k, x)) return `context_display.${k}`;
  }
  return null;
}
/** The engine's checks of a Context frame's display options (model2.py): the name of the first bad field, or null. */
function badContextField(f: J): string | null {
  if (f.grouping !== undefined && !GROUPINGS.includes(f.grouping as string)) return 'grouping';
  if (f.show_number !== undefined && f.show_number !== 'auto' && typeof f.show_number !== 'boolean')
    return 'show_number';
  for (const k of [
    'show_original',
    'strike_original',
    'show_arrow',
    'show_replacement',
    'show_source',
    'show_label',
    'show_meta',
  ])
    if (f[k] !== undefined && typeof f[k] !== 'boolean') return k;
  const ps = f.part_styles;
  if (ps === undefined) return null;
  if (!ps || typeof ps !== 'object' || Array.isArray(ps)) return 'part_styles';
  for (const [part, style] of Object.entries(ps as J)) {
    if (!CONTEXT_PARTS.includes(part) || !style || typeof style !== 'object') return 'part_styles';
    for (const [k, v] of Object.entries(style as J)) {
      if (!PART_STYLE_KEYS.includes(k)) return `part_styles.${part}`;
      if (k === 'border_style' && !BORDER_STYLES.includes(v as string))
        return `part_styles.${part}.${k}`;
      if (['radius', 'padding', 'border_w', 'size'].includes(k) && (typeof v !== 'number' || v < 0))
        return `part_styles.${part}.${k}`;
    }
  }
  return null;
}
/** The fields each frame type accepts (the engine's model2.TYPE_KEYS); anything else is refused. */
const FRAME_KEYS: Record<string, ReadonlySet<string>> = {
  text: new Set([...COMMON_KEYS, ...TEXT_KEYS, 'delta']),
  composition: new Set([
    ...COMMON_KEYS,
    ...TEXT_KEYS,
    'variant_id',
    'revision',
    'page',
    'show_marks',
    'show_title',
    'show_author',
    'show_source',
    'replaced_words',
    'shows',
    'context_view',
    'context_display',
  ]),
  comp_context: new Set([
    ...COMMON_KEYS,
    ...TEXT_KEYS,
    'composition_id',
    'view',
    'align',
    'grouping',
    'show_number',
    'show_original',
    'strike_original',
    'show_arrow',
    'show_replacement',
    'show_source',
    'show_label',
    'show_meta',
    'part_styles',
  ]),
  context: new Set([
    ...COMMON_KEYS,
    ...TEXT_KEYS,
    'group_id',
    'members',
    'limit',
    'show_scores',
    'show_pages',
    'show_source',
    'show_credits',
    'variant_id',
    'revision',
  ]),
  image: new Set([
    ...COMMON_KEYS,
    'asset_id',
    'fit',
    'crop',
    'focal',
    'radius',
    'stroke',
    'stroke_w',
    'filter',
  ]),
  shape: new Set([...COMMON_KEYS, 'kind', 'fill', 'stroke', 'stroke_w']),
};
const DEFAULT_THEME = {
  mark_theme: 'underline',
  passage_theme: 'hover_all',
  typography: 'standard',
  page_numbers: true,
};

interface ExportRec {
  id: string;
  zine_id: string;
  revision: number;
  kind: 'reader' | 'imposed';
  paper: string | null;
  path: string;
  sha256: string;
  created_at: string;
}
interface ZineRec {
  id: string;
  title: string;
  description: string;
  format: Format;
  page_size: string;
  custom_mm: Custom | null;
  theme: Record<string, unknown>;
  pages: Page[];
  riso: RisoSettings;
  revision: number;
  created_at: string;
  updated_at: string;
  exports: ExportRec[];
}

const isResponse = (v: unknown): v is MockResponse =>
  typeof v === 'object' && v !== null && 'status' in v && 'body' in v;

/** The engine's `normalise_size`: the paper (imposed formats) or finished page size (reader) a zine may take. */
function normaliseSize(
  api: MockEngine,
  format: string,
  pageSize: unknown,
  custom: unknown,
): { size: string; custom: Custom | null } | MockResponse {
  const allowed =
    format === 'reader'
      ? [...Object.keys(FINISHED_MM), 'custom']
      : [...Object.keys(PAPER_MM), 'custom'];
  if (typeof pageSize !== 'string' || !allowed.includes(pageSize))
    return api.err(
      'invalid_request',
      `page_size must be one of ${allowed.join(', ')} for ${format}.`,
      422,
      { field: 'page_size' },
    );
  if (pageSize !== 'custom') {
    if (custom !== null && custom !== undefined && Object.keys(custom as object).length > 0)
      return api.err('invalid_request', 'custom_mm is only allowed with page_size custom.', 422, {
        field: 'custom_mm',
      });
    return { size: pageSize, custom: null };
  }
  const c = custom as Partial<Custom> | null;
  if (
    !c ||
    typeof c !== 'object' ||
    Object.keys(c).sort().join() !== 'h_mm,w_mm' ||
    !isNum(c.w_mm) ||
    !isNum(c.h_mm) ||
    c.w_mm < 50 ||
    c.w_mm > 1500 ||
    c.h_mm < 50 ||
    c.h_mm > 1500
  )
    return api.err(
      'invalid_request',
      'custom_mm must be {w_mm, h_mm} with sides of 50-1500 mm.',
      422,
      { field: 'custom_mm' },
    );
  return { size: 'custom', custom: { w_mm: c.w_mm, h_mm: c.h_mm } };
}

function normaliseTheme(
  api: MockEngine,
  value: unknown,
  base: Record<string, unknown>,
): Record<string, unknown> | MockResponse {
  const theme: Record<string, unknown> = { ...DEFAULT_THEME, ...base };
  if (value === undefined || value === null) return theme;
  if (
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !(k in DEFAULT_THEME))
  )
    return api.err(
      'invalid_request',
      `theme may only hold ${Object.keys(DEFAULT_THEME).join(', ')}.`,
      422,
      { field: 'theme' },
    );
  Object.assign(theme, value);
  for (const [key, allowed] of [
    ['mark_theme', MARK_THEMES],
    ['passage_theme', PASSAGE_THEMES],
    ['typography', TYPOGRAPHY],
  ] as const)
    if (!allowed.includes(String(theme[key])))
      return api.err('invalid_request', `theme.${key} must be one of ${allowed.join(', ')}.`, 422, {
        field: `theme.${key}`,
      });
  if (typeof theme.page_numbers !== 'boolean')
    return api.err('invalid_request', 'theme.page_numbers must be true or false.', 422, {
      field: 'theme.page_numbers',
    });
  return theme;
}

export class MockZines {
  readonly zines: ZineRec[] = [];
  /** sha256 -> source path, for pictures uploaded through POST /zines/{id}/assets */
  readonly assets = new Map<string, string>();
  private seq = 0;

  constructor(private readonly api: MockEngine) {
    this.seed();
  }

  find(id: string): ZineRec | undefined {
    return this.zines.find((z) => z.id === id);
  }

  // ------------------------------------------------------------------ seed (fixtures are version-2 zines)
  private seed(): void {
    const text = this.api.texts[0];
    if (!text) return;
    const vid = text.variant_ids[0] ?? '';
    this.add(
      'Orchard Letters',
      'A small zine drawn from the orchard letters and the rain paragraphs.',
      'mini8',
      'A4',
      (zid, w, h) => {
        const tag = zid.slice(-6);
        const page = (i: number, origin: string, frames: Frame[]): Page => ({
          ...blankPage(`pg_${tag}_${i}`),
          origin,
          frames: frames.map((f, z) => ({ ...f, z })),
        });
        const pages = this.defaultPages(zid, 'mini8', 'Orchard Letters', w, h);
        if (vid !== '') {
          const comp = expandLayout(
            'composition',
            w,
            h,
            { variant_id: vid, revision: 0, page: 0 },
            () => `f_${tag}_1_comp`,
          );
          const ctx = expandLayout(
            'paragraph_group',
            w,
            h,
            { group_id: null, variant_id: null, revision: null },
            () => `f_${tag}_2_ctx`,
          );
          pages[1] = page(1, 'spread_pair', comp);
          pages[2] = page(2, 'paragraph_group', ctx);
        }
        let n = 0; // two text frames: keep the ids unique
        const base = expandLayout(
          'text_image',
          w,
          h,
          { asset_id: null },
          (k) => `f_${tag}_3_${k}${n++}`,
        );
        // The layout has two text frames; only the first gets the seed text (the second used to repeat it).
        const firstText = base.findIndex((f) => f.type === 'text');
        pages[3] = page(
          3,
          'text_image',
          base.map((f, k) =>
            f.type === 'text' && k === firstText
              ? {
                  ...f,
                  fit: 'fixed' as const,
                  delta: {
                    text: 'Notes from the orchard, set small.',
                    runs: [{ start: 0, end: 5, bold: true }],
                  },
                }
              : f,
          ),
        );
        return pages;
      },
      this.api.ago(2),
    );
    this.add(
      'Tide Notebook',
      'Reading copy of the tide table drafts.',
      'reader',
      'A5',
      (zid, w, h) => this.defaultPages(zid, 'reader', 'Tide Notebook', w, h),
      this.api.ago(72),
    );
    this.add(
      'Weather Folio',
      'Two sheets of weather language.',
      'two_sheet16',
      'Letter',
      (zid, w, h) => this.defaultPages(zid, 'two_sheet16', 'Weather Folio', w, h),
      this.api.ago(24 * 9),
    );
  }

  /** A cover page, then text and image pages, as the seeded zines start out. */
  private defaultPages(zid: string, format: string, title: string, w: number, h: number): Page[] {
    const tag = zid.slice(-6);
    const n = PAGE_COUNT[format] ?? 2;
    return Array.from({ length: n }, (_, i) => {
      const cover = i === 0;
      let n = 0; // a layout may ask for the same kind twice (two text frames): the counter keeps every id unique
      const id = (k: string) => `f_${tag}_${i}_${k}${n++}`;
      const frames = cover
        ? expandLayout('cover', w, h, { title, subtitle: '', asset_id: null }, id)
        : expandLayout('text_image', w, h, { asset_id: null }, id);
      return {
        ...blankPage(`pg_${tag}_${i}`),
        origin: cover ? 'cover' : 'text_image',
        frames: frames.map((f, z) => ({ ...f, z })),
      };
    });
  }

  private add(
    title: string,
    description: string,
    format: Format,
    pageSize: string,
    pages: (zid: string, w: number, h: number) => Page[],
    stamp: string,
  ): ZineRec {
    const id = this.api.id('zine');
    const size = finishedSize({
      format,
      page_size: pageSize,
      custom_mm: null,
      finished_size_mm: null,
    });
    const z: ZineRec = {
      id,
      title,
      description,
      format,
      page_size: pageSize,
      custom_mm: null,
      theme: { ...DEFAULT_THEME },
      pages: pages(id, size.w, size.h),
      riso: { enabled: false, inks: [], paper: DEFAULT_PAPER },
      revision: 0,
      created_at: stamp,
      updated_at: stamp,
      exports: [],
    };
    this.zines.push(z);
    return z;
  }

  // ------------------------------------------------------------------ views
  private references(pages: Page[]): J[] {
    const out: J[] = [];
    pages.forEach((page, i) => {
      const bg = page.background.asset_id;
      if (bg) out.push({ kind: 'asset', id: bg, page_index: i, missing: !this.assets.has(bg) });
      for (const f of page.frames) {
        if ((f.type === 'composition' || f.type === 'context') && f.variant_id) {
          const v = this.api.variantStore.get(f.variant_id);
          out.push({
            kind: 'variant',
            id: f.variant_id,
            revision: f.revision,
            page_index: i,
            frame_id: f.id,
            latest_revision: v ? v.revision : null,
            trashed: false,
            missing: !v,
          });
        }
        if (f.type === 'context' && f.group_id)
          out.push({
            kind: 'group',
            id: f.group_id,
            page_index: i,
            frame_id: f.id,
            trashed: !this.api.find(this.api.groups, f.group_id),
          });
        if (f.type === 'image' && f.asset_id)
          out.push({
            kind: 'asset',
            id: f.asset_id,
            page_index: i,
            frame_id: f.id,
            missing: !this.assets.has(f.asset_id),
          });
      }
    });
    return out;
  }

  /** The finished page size, or null when the paper is too small for a sheet (the engine's WispError path). */
  private finishedMm(z: ZineRec): Custom | null {
    if (z.format !== 'reader') {
      try {
        const p = paperSize(z.page_size, z.custom_mm);
        geometry(p.w, p.h);
      } catch {
        return null;
      }
    }
    const s = finishedSize({
      format: z.format,
      page_size: z.page_size,
      custom_mm: z.custom_mm,
      finished_size_mm: null,
    });
    return { w_mm: s.w, h_mm: s.h };
  }

  view(z: ZineRec, full = true): J {
    const out: J = {
      id: z.id,
      title: z.title,
      description: z.description,
      format: z.format,
      page_size: z.page_size,
      revision: z.revision,
      created_at: z.created_at,
      updated_at: z.updated_at,
      deleted_at: null,
      custom_mm: z.custom_mm,
      theme: { ...z.theme },
      page_count: z.pages.length,
      export_count: z.exports.length,
      template_version: 'speculate-zine-v2',
      version: 2,
      riso: z.riso,
      finished_size_mm: this.finishedMm(z),
    };
    if (full) {
      out.pages = z.pages;
      out.references = this.references(z.pages);
    }
    return out;
  }

  // ------------------------------------------------------------------ page validation
  private cleanPages(pages: unknown, format: string): { pages: Page[] } | MockResponse {
    const { api } = this;
    if (!Array.isArray(pages))
      return api.err('invalid_request', 'pages must be a list.', 422, { field: 'pages' });
    const fixed = PAGE_COUNT[format] ?? null;
    if (fixed !== null && pages.length !== fixed)
      return api.err('invalid_zine_pages', `A ${format} zine has exactly ${fixed} pages.`, 422, {
        expected: fixed,
        got: pages.length,
      });
    if (fixed === null && (pages.length < 1 || pages.length > 64))
      return api.err('invalid_zine_pages', 'A reader zine has 1 to 64 pages.', 422);
    const seen = new Set<string>();
    const out: Page[] = [];
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i] as Page;
      const id = p.id || `pg_${Math.random().toString(36).slice(2, 10)}`;
      const where = { page_index: i, page_number: i + 1 };
      if (seen.has(id)) return api.err('invalid_zine_page', 'Page ids are unique.', 422, where);
      seen.add(id);
      if ((p.frames?.length ?? 0) > 40)
        return api.err('invalid_zine_page', 'A page holds up to 40 frames.', 422, where);
      for (let n = 0; n < (p.frames ?? []).length; n++) {
        const f = p.frames[n]!;
        const known = FRAME_KEYS[f.type];
        const extra = known
          ? Object.keys(f)
              .filter((k) => !known.has(k))
              .sort()
          : [];
        if (!known || extra.length > 0)
          return api.err(
            'invalid_zine_page',
            known ? 'This frame has unsupported fields.' : 'Unknown frame type.',
            422,
            {
              ...where,
              frame_index: n,
              frame_id: f.id,
              ...(known ? { fields: extra } : { field: 'type' }),
            },
          );
        if (f.type === 'composition' && 'context_display' in f) {
          const bad = badContextDisplay((f as unknown as J).context_display);
          if (bad)
            return api.err('invalid_zine_page', `${bad} is not valid.`, 422, {
              ...where,
              frame_index: n,
              frame_id: f.id,
              field: bad,
            });
        }
        if (f.type === 'comp_context') {
          const bad = badContextField(f as unknown as J);
          if (bad)
            return api.err('invalid_zine_page', `${bad} is not valid for a Context frame.`, 422, {
              ...where,
              frame_index: n,
              frame_id: f.id,
              field: bad,
            });
        }
        const b = f.box;
        const thin = f.type === 'shape' && f.kind === 'line';
        if (
          !b ||
          (!thin && (b.w < 0.03 - 1e-9 || b.h < 0.03 - 1e-9)) ||
          b.x < -0.05 - 1e-9 ||
          b.y < -0.05 - 1e-9 ||
          b.x + b.w > 1.05 + 1e-9 ||
          b.y + b.h > 1.05 + 1e-9
        )
          return api.err(
            'invalid_zine_page',
            'A frame is at least 3% of the page and bleeds at most 5% past the edge.',
            422,
            { ...where, frame_index: n, frame_id: f.id, field: 'box' },
          );
      }
      out.push({
        id,
        origin: p.origin ?? null,
        background: p.background ?? { color: null, asset_id: null, fit: 'cover' },
        frames: normaliseZ(p.frames ?? []),
        guides: {
          x: [...new Set(p.guides?.x ?? [])].sort((a, b) => a - b),
          y: [...new Set(p.guides?.y ?? [])].sort((a, b) => a - b),
        },
      });
    }
    return { pages: out };
  }

  // ------------------------------------------------------------------ router
  request(
    method: string,
    pathPart: string,
    body: Body,
    query: Record<string, string>,
  ): MockResponse {
    const { api } = this;
    const seg = pathPart.replace(/^\/v2\//, '').split('/');
    if (seg[0] !== 'zines') return api.err('not_found', `No such route: ${pathPart}`, 404);

    // routes without a zine id
    if (seg.length === 2 && seg[1] === 'riso-inks' && method === 'GET')
      return api.ok({ inks: RISO_CATALOGUE, max_inks: MAX_INKS, default_paper: DEFAULT_PAPER });
    if (seg.length === 2 && seg[1] === 'layouts' && method === 'GET') {
      const w = Number(query.width_mm);
      const h = Number(query.height_mm);
      if (!(w >= 20 && w <= 2000 && h >= 20 && h <= 2000))
        return api.err('invalid_request', 'width_mm and height_mm are 20-2000.', 422);
      return api.ok({
        model: 'speculate-zine-v2',
        page: { w_mm: w, h_mm: h },
        layouts: describeLayouts(w, h),
      });
    }
    if (seg.length === 3 && seg[1] === 'assets' && method === 'GET') {
      if (!/^[0-9a-f]{64}$/.test(seg[2]!))
        return api.err('asset_not_found', 'No such picture.', 404);
      return { status: 200, binary: picture(seg[2]!, query) } as MockResponse;
    }
    if (seg.length === 1) {
      if (method === 'GET') {
        const q = str(query.q).toLowerCase();
        const rows = [...this.zines]
          .sort((a, b) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : 0))
          .filter((z) => q === '' || `${z.title} ${z.description}`.toLowerCase().includes(q))
          .map((z) => this.view(z, false));
        return api.ok({ zines: rows });
      }
      if (method === 'POST') return this.create(body);
    }

    const z = seg.length > 1 ? this.find(seg[1]!) : undefined;
    if (!z) return api.err('zine_not_found', 'No such zine.', 404, { id: seg[1] ?? '' });
    if (seg.length === 2) {
      if (method === 'GET') return api.ok({ zine: this.view(z) });
      if (method === 'PATCH') return this.patch(z, body);
      if (method === 'DELETE') return api.trashDelete('zine', this.zines, z, z.title);
    }
    if (seg.length === 3 && method === 'POST') {
      if (seg[2] === 'pages') return this.addPage(z, body);
      if (seg[2] === 'assets') return this.addAsset(body);
      if (seg[2] === 'impose') return this.impose(z, body);
      if (seg[2] === 'upgrade') return this.upgrade(z, body);
    }
    if (seg.length === 3 && seg[2] === 'exports' && method === 'GET')
      return api.ok({ exports: [...z.exports].reverse() });
    return api.err('not_found', `No such route: ${pathPart}`, 404);
  }

  // ------------------------------------------------------------------ create / patch
  private create(body: Body): MockResponse {
    const { api } = this;
    const title = str(body.title).trim();
    if (title === '')
      return api.err('invalid_request', 'title is required.', 422, { field: 'title' });
    const format = str(body.format);
    if (!(FORMAT_IDS as readonly string[]).includes(format))
      return api.err('invalid_request', 'format must be one of mini8, two_sheet16, reader.', 422, {
        field: 'format',
      });
    const version = body.version === undefined ? 2 : body.version;
    if (version === 1)
      return api.err(
        'invalid_request',
        'Template (version 1) zines are retired; new zines use the freeform model (version 2).',
        422,
        { field: 'version' },
      );
    if (version !== 2)
      return api.err(
        'invalid_request',
        'version must be 2 (freeform frames); template (version 1) zines are retired.',
        422,
        { field: 'version' },
      );
    const size = normaliseSize(api, format, body.page_size, body.custom_mm);
    if (isResponse(size)) return size;
    const theme = normaliseTheme(api, body.theme, {});
    if (isResponse(theme)) return theme;
    const riso = cleanRiso(api, body.riso, { enabled: false, inks: [], paper: DEFAULT_PAPER });
    if (riso.error) return riso.error;
    const given =
      body.pages === undefined || body.pages === null
        ? Array.from({ length: PAGE_COUNT[format] ?? 1 }, () => blankPage())
        : body.pages;
    const cp = this.cleanPages(given, format);
    if (isResponse(cp)) return cp;
    const stamp = api.stamp();
    const z: ZineRec = {
      id: api.id('zine'),
      title,
      description: str(body.description),
      format: format as Format,
      page_size: size.size,
      custom_mm: size.custom,
      theme,
      pages: cp.pages,
      riso: riso.riso!,
      revision: 0,
      created_at: stamp,
      updated_at: stamp,
      exports: [],
    };
    this.zines.push(z);
    return api.ok({ zine: this.view(z) }, 201);
  }

  private patch(z: ZineRec, body: Body): MockResponse {
    const { api } = this;
    const expected = body.expected_revision;
    if (!isNum(expected) || !Number.isInteger(expected) || expected < 0)
      return api.err('invalid_request', 'expected_revision must be a non-negative integer.', 422, {
        field: 'expected_revision',
      });
    if (expected !== z.revision)
      return api.err('stale_revision', 'The zine changed since it was loaded.', 409, {
        current_revision: z.revision,
      });
    if ('version' in body && body.version !== 2)
      return api.err(
        'invalid_request',
        "A zine's model version changes only through POST /zines/{id}/upgrade.",
        422,
        { field: 'version' },
      );
    for (const k of ['background', 'guides'])
      if (k in body)
        return api.err('invalid_request', `${k} belongs to a page: send it inside pages[].`, 422, {
          field: k,
        });
    const format = 'format' in body ? str(body.format) : z.format;
    if (!(FORMAT_IDS as readonly string[]).includes(format))
      return api.err('invalid_request', 'format must be one of mini8, two_sheet16, reader.', 422, {
        field: 'format',
      });
    let pageSize = z.page_size;
    let custom = z.custom_mm;
    if ('page_size' in body || 'custom_mm' in body || format !== z.format) {
      const size = normaliseSize(
        api,
        format,
        'page_size' in body ? body.page_size : format === z.format ? z.page_size : undefined,
        'custom_mm' in body ? body.custom_mm : 'page_size' in body ? null : z.custom_mm,
      );
      if (isResponse(size)) return size;
      pageSize = size.size;
      custom = size.custom;
    }
    const title = 'title' in body ? str(body.title).trim() : z.title;
    if (title === '')
      return api.err('invalid_request', 'title is required.', 422, { field: 'title' });
    const theme = normaliseTheme(api, body.theme, z.theme);
    if (isResponse(theme)) return theme;
    const risoIn = cleanRiso(api, body.riso, z.riso);
    if (risoIn.error) return risoIn.error;
    const riso = risoIn.riso!;
    const cp = this.cleanPages('pages' in body ? body.pages : z.pages, format);
    if (isResponse(cp)) return cp;
    let pages = cp.pages;
    let report: RisoReport | undefined;
    const turned =
      riso.enabled &&
      (!z.riso.enabled || riso.inks.join() !== z.riso.inks.join() || riso.paper !== z.riso.paper);
    if (turned) {
      const c = convertToRiso(pages, riso.inks, riso.paper);
      pages = c.pages;
      report = c.report;
    }
    const bad = scanFree(pages, riso);
    if (bad) return api.err(bad.code, bad.message, 422, bad.details);
    z.title = title;
    if ('description' in body) z.description = str(body.description);
    z.format = format as Format;
    z.page_size = pageSize;
    z.custom_mm = custom;
    z.theme = theme;
    z.pages = pages;
    z.riso = riso;
    z.revision += 1;
    z.updated_at = api.stamp();
    const out = this.view(z);
    if (report) out.riso_report = report;
    return api.ok({ zine: out });
  }

  /** Every zine here is already freeform, as in a freshly migrated engine. */
  private upgrade(z: ZineRec, body: Body): MockResponse {
    const { api } = this;
    if (!isNum(body.expected_revision) || !Number.isInteger(body.expected_revision))
      return api.err('invalid_request', "expected_revision must match the zine's revision.", 422, {
        current_revision: z.revision,
      });
    if (body.expected_revision !== z.revision)
      return api.err('stale_revision', "expected_revision must match the zine's revision.", 409, {
        current_revision: z.revision,
      });
    return api.err('zine_already_v2', 'This zine already uses the freeform model.', 409);
  }

  private addPage(z: ZineRec, body: Body): MockResponse {
    const { api } = this;
    if (body.expected_revision !== z.revision)
      return api.err('stale_revision', 'This zine changed since you loaded it.', 409, {
        current_revision: z.revision,
      });
    const layout = String(body.layout);
    if (!LAYOUT_IDS.includes(layout))
      return api.err('invalid_request', 'Unknown layout.', 422, { field: 'layout' });
    const size = finishedSize({
      format: z.format,
      page_size: z.page_size,
      custom_mm: z.custom_mm,
      finished_size_mm: null,
    });
    const frames = expandLayout(layout, size.w, size.h, (body.params as J) ?? {}).map((f, i) => ({
      ...f,
      z: i,
    }));
    const page: Page = { ...blankPage(), origin: layout, frames };
    const index = typeof body.index === 'number' ? body.index : z.pages.length;
    if (z.format !== 'reader') {
      if (typeof body.index !== 'number' || body.replace === false)
        return api.err(
          'zine_page_count_fixed',
          'This zine has a fixed number of pages: replace one.',
          422,
        );
      const old = z.pages[index];
      if (!old)
        return api.err('invalid_request', 'index is out of range.', 422, { field: 'index' });
      z.pages = z.pages.map((p, i) => (i === index ? { ...page, background: old.background } : p));
    } else if (body.replace === true && z.pages[index])
      z.pages = z.pages.map((p, i) => (i === index ? { ...page, background: p.background } : p));
    else z.pages = [...z.pages.slice(0, index), page, ...z.pages.slice(index)];
    z.revision += 1;
    z.updated_at = api.stamp();
    return api.ok({ zine: this.view(z) });
  }

  private addAsset(body: Body): MockResponse {
    const path = str(body.path);
    const ext = extension(path).toLowerCase();
    if (!['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext))
      return this.api.err(
        'unsupported_image',
        'Only PNG, JPEG, WebP and GIF images can be placed in a zine.',
        422,
        { path },
      );
    const sha = sha256Hex(path);
    this.assets.set(sha, path);
    return this.api.ok(
      {
        asset: {
          sha256: sha,
          // WebP and GIF are stored as PNG, as the engine does
          ext: ext === 'jpg' || ext === 'jpeg' ? 'jpg' : 'png',
          size_bytes: 1024,
          width: 640,
          height: 480,
        },
      },
      201,
    );
  }

  // ------------------------------------------------------------------ impose
  private impose(z: ZineRec, body: Body): MockResponse {
    const { api } = this;
    // "reader" is also allowed on a booklet zine: one page per zine page, no imposition
    const reader = z.format === 'reader' || body.format === 'reader';
    const format = reader ? 'reader' : z.format;
    const sep = body.separations as { ink: string; pages_pdf_path: string }[] | undefined;
    if (!sep && typeof body.pages_pdf_path !== 'string')
      return api.err('invalid_request', 'pages_pdf_path must be a file path.', 422, {
        field: 'pages_pdf_path',
      });
    if (body.format !== undefined && body.format !== z.format && body.format !== 'reader')
      return api.err('zine_format_mismatch', "The format must equal the zine's.", 422);
    if (sep) {
      if (!z.riso.enabled) return api.err('riso_not_enabled', 'Separations need riso mode.', 422);
      if (
        sep.length !== z.riso.inks.length ||
        sep.some((s, i) => s.ink !== z.riso.inks[i] && !z.riso.inks.includes(s.ink))
      )
        return api.err('riso_separations_mismatch', 'Send exactly one plate per ink.', 422, {
          expected: z.riso.inks,
          got: sep.map((s) => s.ink),
        });
    }
    let paper: string | null = null;
    let sheets = 0;
    if (format === 'reader') {
      if (body.paper !== undefined)
        return api.err('invalid_paper', 'A reader PDF has no paper.', 422);
    } else {
      const p = body.paper ?? z.page_size;
      try {
        const dims = paperSize(
          typeof p === 'string' ? p : 'custom',
          typeof p === 'object'
            ? { w_mm: (p as J).w_mm as number, h_mm: (p as J).h_mm as number }
            : null,
        );
        geometry(dims.w, dims.h);
      } catch {
        return api.err('paper_too_small', 'That paper is too small for this zine.', 422);
      }
      paper = typeof p === 'string' ? p : 'custom';
      if (typeof p === 'string' && !(p in PAPER_MM))
        return api.err(
          'invalid_paper',
          'paper must be A4, Letter, A3, Tabloid or {w_mm, h_mm}.',
          422,
        );
      sheets = format === 'mini8' ? 1 : 2;
    }
    const plates = sep ? sep.length : 1;
    const outputPages = format === 'reader' ? z.pages.length * plates : sheets * plates;
    const slug =
      z.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'zine';
    const mk = (suffix: string, kind: 'reader' | 'imposed'): ExportRec => {
      this.seq += 1;
      const path =
        (typeof body.output_path === 'string' && body.output_path) ||
        `${String(body.output_dir ?? '/exports').replace(/[\\/]+$/, '')}/${slug}-${suffix}.pdf`;
      return {
        id: `exp_${this.seq}`,
        zine_id: z.id,
        revision: z.revision,
        kind,
        paper: sep ? `${paper ?? 'reader'} · separations` : paper,
        path,
        sha256: sha256Hex(`${z.id}:${this.seq}`),
        created_at: new Date().toISOString(),
      };
    };
    const kind = format === 'reader' ? 'reader' : 'imposed';
    const exports =
      sep && body.per_ink_files
        ? sep.map((s) => mk(`imposed-${s.ink}-${paper ?? 'reader'}`, kind))
        : [mk(format === 'reader' ? 'reader' : `imposed-${paper}`, kind)];
    z.exports.push(...exports);
    return api.ok(
      {
        export: exports[0],
        exports,
        format,
        pages: z.pages.length,
        sheets,
        plates,
        output_pages: outputPages,
        marks: body.marks !== false,
      },
      201,
    );
  }
}
