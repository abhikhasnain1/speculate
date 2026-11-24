// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { unwrap } from '../../../src/api/client';
import { directMockApi } from '../../contract/helpers';
import {
  blankPage,
  newCompositionFrame,
  newShapeFrame,
  newTextFrame,
} from '../../../src/features/zines/model';

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function req(
  api: ReturnType<typeof directMockApi>['api'],
  method: string,
  path: string,
  body?: unknown,
) {
  const r = await api.client.request<J>(method, path, body);
  return r;
}

describe('mock zine seed text', () => {
  it('page 4 of Orchard Letters has its seed text once, not in both text frames', async () => {
    const { api } = directMockApi();
    const list = (await req(api, 'GET', '/v2/zines')) as J;
    const id = (list.data.zines as J[]).find((z) => z.title === 'Orchard Letters')!.id;
    const z = ((await req(api, 'GET', `/v2/zines/${id}?v=2`)) as J).data.zine as J;
    const texts = (z.pages[3].frames as J[]).filter((f) => f.type === 'text');
    expect(texts).toHaveLength(2);
    expect(texts.map((f) => f.delta.text)).toEqual(['Notes from the orchard, set small.', '']);
  });
});

describe('mock zines (freeform model v2, the only model since S9c)', () => {
  it('seeds version-2 zines: Orchard Letters has 8 freeform pages with a pinned composition', async () => {
    const { api } = directMockApi();
    const list = (await req(api, 'GET', '/v2/zines')) as J;
    const zines = list.data.zines as J[];
    expect(zines.map((z) => z.title)).toEqual([
      'Orchard Letters',
      'Tide Notebook',
      'Weather Folio',
    ]);
    expect(
      zines.every(
        (z) =>
          z.version === 2 &&
          z.template_version === 'speculate-zine-v2' &&
          z.riso.enabled === false &&
          z.pages === undefined,
      ),
    ).toBe(true);
    const detail = (await req(api, 'GET', '/v2/zines/zine_mock0023')) as J;
    const z = detail.data.zine;
    expect(z).toMatchObject({
      format: 'mini8',
      page_size: 'A4',
      revision: 0,
      page_count: 8,
      finished_size_mm: { w_mm: 69, h_mm: 94.5 },
    });
    expect(z.pages).toHaveLength(8);
    expect(z.pages[1].frames[0].type).toBe('composition');
    expect(z.pages[3].frames.some((f: J) => f.type === 'text')).toBe(true);
    expect(z.references).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'variant', page_index: 1, revision: 0, missing: false }),
      ]),
    );
    const reader = (await req(api, 'GET', '/v2/zines/zine_mock0024')) as J;
    expect(reader.data.zine.finished_size_mm).toEqual({ w_mm: 148, h_mm: 210 });
  });

  it('defaults to version 2 and refuses version 1 like the engine', async () => {
    const { api } = directMockApi();
    const body = { title: 'Plain', format: 'reader', page_size: 'A6' };
    const made = (await req(api, 'POST', '/v2/zines', body)) as J;
    expect(made.status).toBe(201);
    expect(made.data.zine).toMatchObject({ version: 2, page_count: 1, revision: 0 });
    for (const version of [1, 3, '2']) {
      const bad = (await req(api, 'POST', '/v2/zines', { ...body, version })) as J;
      expect(bad.status).toBe(422);
      expect(bad.error).toMatchObject({ code: 'invalid_request', details: { field: 'version' } });
    }
    const sized = (await req(api, 'POST', '/v2/zines', { ...body, page_size: 'A1' })) as J;
    expect(sized.error.details).toMatchObject({ field: 'page_size' });
    const noTitle = (await req(api, 'POST', '/v2/zines', { ...body, title: ' ' })) as J;
    expect(noTitle.error.details).toMatchObject({ field: 'title' });
    const wrongCount = (await req(api, 'POST', '/v2/zines', {
      ...body,
      format: 'mini8',
      page_size: 'A4',
      pages: [blankPage('a')],
    })) as J;
    expect(wrongCount.error.code).toBe('invalid_zine_pages');
  });

  it('has no preview, export or zine job routes, and every zine is already freeform', async () => {
    const { api } = directMockApi();
    for (const path of ['preview', 'export']) {
      const gone = (await req(api, 'POST', `/v2/zines/zine_mock0023/${path}`, {})) as J;
      expect(gone.status).toBe(404);
    }
    expect(((await req(api, 'GET', '/v2/jobs/zjob_mock0001')) as J).status).toBe(404);
    const up = (await req(api, 'POST', '/v2/zines/zine_mock0023/upgrade', {
      expected_revision: 0,
    })) as J;
    expect(up.status).toBe(409);
    expect(up.error.code).toBe('zine_already_v2');
  });

  it('validates title, theme and format on save, and moves a saved zine to the top of the list', async () => {
    const { api } = directMockApi();
    const patch = (body: J) => req(api, 'PATCH', '/v2/zines/zine_mock0024', body) as Promise<J>;
    expect(
      (await patch({ expected_revision: 0, theme: { mark_theme: 'nope' } })).error.details,
    ).toEqual({
      field: 'theme.mark_theme',
    });
    expect((await patch({ expected_revision: 0, version: 1 })).error.details).toEqual({
      field: 'version',
    });
    expect(
      (await patch({ expected_revision: 0, format: 'mini8', page_size: 'A4' })).error.code,
    ).toBe('invalid_zine_pages');
    const saved = await patch({
      expected_revision: 0,
      title: 'Tide Notebook II',
      theme: { mark_theme: 'block' },
    });
    expect(saved.data.zine).toMatchObject({ revision: 1, title: 'Tide Notebook II' });
    expect(saved.data.zine.theme).toMatchObject({
      mark_theme: 'block',
      passage_theme: 'hover_all',
    });
    const list = (await req(api, 'GET', '/v2/zines')) as J;
    expect(list.data.zines[0].id).toBe('zine_mock0024');
  });

  it('adds picture assets, lists exports and refuses unsupported images', async () => {
    const { api } = directMockApi();
    const ok = (await req(api, 'POST', '/v2/zines/zine_mock0023/assets', {
      path: 'C:/pics/orchard.png',
    })) as J;
    expect(ok.data.asset).toMatchObject({ ext: 'png', width: 640, height: 480 });
    expect(ok.data.asset.sha256).toMatch(/^[0-9a-f]{64}$/);
    const bad = (await req(api, 'POST', '/v2/zines/zine_mock0023/assets', {
      path: 'C:/pics/orchard.svg',
    })) as J;
    expect(bad.error.code).toBe('unsupported_image');
    await req(api, 'POST', '/v2/zines/zine_mock0023/impose', {
      pages_pdf_path: '/tmp/x.pdf',
      output_path: '/tmp/o.pdf',
    });
    const exports = (await req(api, 'GET', '/v2/zines/zine_mock0023/exports')) as J;
    expect(exports.data.exports).toHaveLength(1);
    const detail = (await req(api, 'GET', '/v2/zines/zine_mock0023')) as J;
    expect(detail.data.zine.export_count).toBe(1);
  });

  it('puts a deleted zine in the trash and restores it', async () => {
    const { api } = directMockApi();
    unwrap(await api.deleteZine('zine_mock0025'));
    expect(unwrap(await api.listZines()).zines).toHaveLength(2);
    expect(((await req(api, 'GET', '/v2/zines/zine_mock0025')) as J).status).toBe(404);
    expect(unwrap(await api.listTrash()).items[0]).toMatchObject({
      kind: 'zine',
      id: 'zine_mock0025',
      name: 'Weather Folio',
    });
    unwrap(await api.restoreTrash('zine', 'zine_mock0025'));
    expect(unwrap(await api.listZines()).zines).toHaveLength(3);
  });

  it('references report a pinned variant that has moved on', async () => {
    const { api, engine } = directMockApi();
    const detail = (await req(api, 'GET', '/v2/zines/zine_mock0023')) as J;
    const ref = detail.data.zine.references.find((r: J) => r.kind === 'variant');
    expect(ref.latest_revision).toBe(ref.revision);
    engine.variantStore.get(ref.id)!.revision += 1;
    const later = (await req(api, 'GET', '/v2/zines/zine_mock0023')) as J;
    expect(later.data.zine.references.find((r: J) => r.kind === 'variant')).toMatchObject({
      revision: 0,
      latest_revision: ref.revision + 1,
    });
  });

  it('creates a v2 zine with blank pages and saves frames with a revision', async () => {
    const { api } = directMockApi();
    const created = (await req(api, 'POST', '/v2/zines', {
      title: 'New',
      format: 'reader',
      page_size: 'A6',
      version: 2,
    })) as J;
    expect(created.status).toBe(201);
    const z = created.data.zine;
    expect(z.version).toBe(2);
    expect(z.pages).toHaveLength(1);
    const t = newTextFrame({ x: 0.1, y: 0.1, w: 0.5, h: 0.2 }, 'hi');
    const saved = (await req(api, 'PATCH', `/v2/zines/${z.id}`, {
      expected_revision: 0,
      pages: [{ ...blankPage('a'), frames: [t] }],
    })) as J;
    expect(saved.data.zine.revision).toBe(1);
    const stale = (await req(api, 'PATCH', `/v2/zines/${z.id}`, {
      expected_revision: 0,
      title: 'x',
    })) as J;
    expect(stale.status).toBe(409);
    expect(stale.error.code).toBe('stale_revision');
    const bad = (await req(api, 'PATCH', `/v2/zines/${z.id}`, {
      expected_revision: 1,
      pages: [{ ...blankPage('a'), frames: [{ ...t, box: { x: 0, y: 0, w: 0.01, h: 0.5 } }] }],
    })) as J;
    expect(bad.status).toBe(422);
    expect(bad.error.details).toMatchObject({ page_index: 0, frame_id: t.id });
  });

  it('refuses fields a frame type does not have, as the engine does', async () => {
    const { api } = directMockApi();
    const made = (await req(api, 'POST', '/v2/zines', {
      title: 'F',
      format: 'reader',
      page_size: 'A6',
    })) as J;
    const z = made.data.zine;
    const comp = newCompositionFrame({ x: 0.1, y: 0.1, w: 0.5, h: 0.2 });
    expect('delta' in comp).toBe(false); // composition and context frames carry no text delta
    const ok = (await req(api, 'PATCH', `/v2/zines/${z.id}`, {
      expected_revision: 0,
      pages: [{ ...blankPage('a'), frames: [comp] }],
    })) as J;
    expect(ok.status).toBe(200);
    const stray = (await req(api, 'PATCH', `/v2/zines/${z.id}`, {
      expected_revision: 1,
      pages: [{ ...blankPage('a'), frames: [{ ...comp, delta: { text: '', runs: [] } }] }],
    })) as J;
    expect(stray.status).toBe(422);
    expect(stray.error).toMatchObject({
      code: 'invalid_zine_page',
      details: { frame_id: comp.id, fields: ['delta'] },
    });
  });

  it('enforces riso colour rules and converts when turned on', async () => {
    const { api } = directMockApi();
    const z = (
      (await req(api, 'POST', '/v2/zines', {
        title: 'R',
        format: 'reader',
        page_size: 'A6',
        version: 2,
      })) as J
    ).data.zine;
    const s = newShapeFrame({ x: 0.1, y: 0.1, w: 0.3, h: 0.3 }, 'rect', '#ff48b0');
    const on = (await req(api, 'PATCH', `/v2/zines/${z.id}`, {
      expected_revision: 0,
      pages: [{ ...blankPage('a'), frames: [s] }],
      riso: { enabled: true, inks: ['fluorescent_pink', 'blue'] },
    })) as J;
    expect(on.data.zine.riso_report.changed_count).toBe(1);
    expect(on.data.zine.pages[0].frames[0].fill).toMatchObject({ ink: 'fluorescent_pink' });
    const free = (await req(api, 'PATCH', `/v2/zines/${z.id}`, {
      expected_revision: 1,
      pages: [{ ...blankPage('a'), frames: [{ ...s, fill: '#00ff00' }] }],
    })) as J;
    expect(free.error.code).toBe('riso_free_colour');
    const wrongInk = (await req(api, 'PATCH', `/v2/zines/${z.id}`, {
      expected_revision: 1,
      pages: [{ ...blankPage('a'), frames: [{ ...s, fill: { ink: 'yellow', tint: 50 } }] }],
    })) as J;
    expect(wrongInk.error.code).toBe('riso_ink_not_in_set');
    const four = (await req(api, 'PATCH', `/v2/zines/${z.id}`, {
      expected_revision: 1,
      riso: { inks: ['black', 'blue', 'red', 'teal'] },
    })) as J;
    expect(four.error.code).toBe('invalid_riso');
  });

  it('serves ink catalogue, layouts, derivatives and imposes', async () => {
    const { api } = directMockApi();
    const inks = (await req(api, 'GET', '/v2/zines/riso-inks')) as J;
    expect(inks.data.inks).toHaveLength(22);
    expect(inks.data.max_inks).toBe(3);
    const layouts = (await req(api, 'GET', '/v2/zines/layouts?width_mm=74&height_mm=105')) as J;
    expect(layouts.data.layouts.map((l: J) => l.id)).toContain('text_image');
    expect(
      ((await req(api, 'GET', '/v2/zines/layouts?width_mm=5&height_mm=105')) as J).status,
    ).toBe(422);
    const z = (
      (await req(api, 'POST', '/v2/zines', {
        title: 'M',
        format: 'mini8',
        page_size: 'A4',
        version: 2,
      })) as J
    ).data.zine;
    const imp = (await req(api, 'POST', `/v2/zines/${z.id}/impose`, {
      pages_pdf_path: '/tmp/x.pdf',
      paper: 'A4',
      output_path: '/tmp/out.pdf',
    })) as J;
    expect(imp.status).toBe(201);
    expect(imp.data).toMatchObject({
      format: 'mini8',
      pages: 8,
      sheets: 1,
      plates: 1,
      output_pages: 1,
    });
    const noRiso = (await req(api, 'POST', `/v2/zines/${z.id}/impose`, {
      separations: [{ ink: 'blue', pages_pdf_path: '/x' }],
      paper: 'A4',
    })) as J;
    expect(noRiso.error.code).toBe('riso_not_enabled');
    const small = (await req(api, 'POST', `/v2/zines/${z.id}/impose`, {
      pages_pdf_path: '/x',
      paper: { w_mm: 100, h_mm: 80 },
    })) as J;
    expect(small.error.code).toBe('paper_too_small');
  });

  it('fixed-count zines replace a page when a layout is added', async () => {
    const { api } = directMockApi();
    const z = (
      (await req(api, 'POST', '/v2/zines', {
        title: 'M',
        format: 'mini8',
        page_size: 'A4',
        version: 2,
      })) as J
    ).data.zine;
    const no = (await req(api, 'POST', `/v2/zines/${z.id}/pages`, {
      expected_revision: 0,
      layout: 'text',
    })) as J;
    expect(no.error.code).toBe('zine_page_count_fixed');
    const yes = (await req(api, 'POST', `/v2/zines/${z.id}/pages`, {
      expected_revision: 0,
      layout: 'text_image',
      index: 2,
      replace: true,
    })) as J;
    expect(yes.data.zine.pages).toHaveLength(8);
    expect(yes.data.zine.pages[2].frames).toHaveLength(3);
    expect(yes.data.zine.pages[2].origin).toBe('text_image');
  });

  it('derivatives are deterministic images', async () => {
    const { engine } = directMockApi();
    const sha = 'a'.repeat(64);
    const a = engine.handle('GET', `/v2/zines/assets/${sha}?filter=riso:blue`, null);
    const b = engine.handle('GET', `/v2/zines/assets/${sha}?filter=riso:blue`, null);
    expect(a.binary?.contentType).toBe('image/png');
    expect([...a.binary!.bytes]).toEqual([...b.binary!.bytes]);
    const c = engine.handle(
      'GET',
      `/v2/zines/assets/${sha}?separate=blue&mode=halftone&inks=blue`,
      null,
    );
    expect(c.binary!.bytes.length).toBeGreaterThan(100);
  });

  it('seeds every frame with an id that is unique within its zine', async () => {
    const { api } = directMockApi();
    const list = unwrap(await api.client.request<J>('GET', '/v2/zines')) as J;
    for (const z of list.zines as J[]) {
      const full = unwrap(await api.client.request<J>('GET', `/v2/zines/${z.id}`)) as J;
      const ids = (full.zine.pages as J[]).flatMap((p) => (p.frames as J[]).map((f) => f.id));
      expect(ids.length).toBeGreaterThan(3);
      expect(new Set(ids).size, `${z.title} repeats a frame id`).toBe(ids.length);
    }
  });

  it('takes PNG, JPEG, WebP and GIF pictures (the last two are stored as PNG) and refuses the rest', async () => {
    const { api } = directMockApi();
    const list = unwrap(await api.client.request<J>('GET', '/v2/zines')) as J;
    const id = (list.zines as J[])[0]!.id as string;
    const up = async (path: string) =>
      api.client.request<J>('POST', `/v2/zines/${id}/assets`, { path });
    for (const [file, ext] of [
      ['C:/p/a.png', 'png'],
      ['C:/p/a.JPG', 'jpg'],
      ['C:/p/a.webp', 'png'],
      ['C:/p/a.gif', 'png'],
    ] as const) {
      const r = await up(file);
      expect(r.ok, file).toBe(true);
      if (r.ok) expect(r.data.asset.ext).toBe(ext);
    }
    const bad = await up('C:/p/a.svg');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.code).toBe('unsupported_image');
  });
});
