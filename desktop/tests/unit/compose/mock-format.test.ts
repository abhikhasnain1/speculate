// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { directMockApi } from '../../contract/helpers';
import { useComposeEndpointsFor } from './endpoints';
import { unwrap } from '../../../src/api/client';
import type { Variant } from '../../../src/api/types';

async function setup() {
  const { api, engine } = directMockApi();
  const text = unwrap(
    await api.createText({ title: 'T', text: 'The grey harbour keeps a lantern.' }),
  ).text;
  const v = unwrap(await api.createVariant(text.id, {})).variant;
  return { api, engine, ep: useComposeEndpointsFor(api), id: v.id };
}
const get = async (api: Awaited<ReturnType<typeof setup>>['api'], id: string): Promise<Variant> =>
  unwrap(await api.getVariant(id)).variant;

describe('mock format layer (src/mock/ext/compose.ts)', () => {
  it('sets, merges and clears runs, rejects no-ops and bad input', async () => {
    const { api, ep, id } = await setup();
    const r = await ep.format(id, {
      expected_revision: 0,
      runs_set: [{ start: 0, end: 3, bold: true }],
    });
    expect(r.ok).toBe(true);
    let v = await get(api, id);
    expect(v.format.runs).toHaveLength(1);
    expect(v.format.runs[0]).toMatchObject({ start: 0, end: 3, bold: true, italic: false });
    await ep.format(id, { expected_revision: 1, runs_set: [{ start: 3, end: 8, bold: true }] });
    expect((await get(api, id)).format.runs).toHaveLength(1); // adjacent equal runs merge
    await ep.format(id, {
      expected_revision: 2,
      runs_set: [{ start: 2, end: 5, bold: false, italic: true }],
    });
    v = await get(api, id);
    expect(v.format.runs.map((x) => [x.start, x.end, x.bold, x.italic])).toEqual([
      [0, 2, true, false],
      [2, 5, false, true],
      [5, 8, true, false],
    ]);
    const noop = await ep.format(id, {
      expected_revision: 3,
      runs_set: [{ start: 0, end: 2, bold: true }],
    });
    expect(noop.ok).toBe(false);
    if (!noop.ok) expect(noop.error.code).toBe('no_change');
    const bad = await ep.format(id, { expected_revision: 3, block: { align: 'diagonal' } });
    expect(bad.ok).toBe(false);
    const stale = await ep.format(id, { expected_revision: 0, block: { size: 20 } });
    if (!stale.ok) expect(stale.error.code).toBe('stale_revision');
  });
  it('stores effects in block.effects', async () => {
    const { api, ep, id } = await setup();
    await ep.format(id, {
      expected_revision: 0,
      block: { effects: { preset: 'riso', marks: { style: 'riso_overprint' } } },
    });
    const v = await get(api, id);
    expect(v.format.block.effects).toMatchObject({
      preset: 'riso',
      marks: { style: 'riso_overprint' },
    });
  });
  it('runs follow edits and undo is one history for format and text', async () => {
    const { api, ep, id } = await setup();
    await ep.format(id, { expected_revision: 0, runs_set: [{ start: 4, end: 8, italic: true }] });
    unwrap(
      await api.editVariant(id, {
        expected_revision: 1,
        char_start: 0,
        char_end: 0,
        replacement: 'XX ',
      }),
    );
    expect((await get(api, id)).format.runs[0]).toMatchObject({ start: 7, end: 11 });
    unwrap(await api.undoVariant(id)); // the edit
    expect((await get(api, id)).format.runs[0]).toMatchObject({ start: 4, end: 8 });
    unwrap(await api.undoVariant(id)); // the format
    const v = await get(api, id);
    expect(v.format.runs).toEqual([]);
    expect(v.can_undo).toBe(false);
  });
  it('revert restores the original text and clears formatting, and undo brings it back', async () => {
    const { api, ep, id } = await setup();
    unwrap(
      await api.editVariant(id, {
        expected_revision: 0,
        char_start: 4,
        char_end: 8,
        replacement: 'pale',
      }),
    );
    await ep.format(id, { expected_revision: 1, runs_set: [{ start: 0, end: 3, bold: true }] });
    const r = await ep.revertAll(id, 2);
    expect(r.ok).toBe(true);
    let v = await get(api, id);
    expect(v.current_text).toBe('The grey harbour keeps a lantern.');
    expect(v.format.runs).toEqual([]);
    unwrap(await api.undoVariant(id));
    v = await get(api, id);
    expect(v.current_text).toContain('pale');
    expect(v.format.runs).toHaveLength(1);
    const again = await ep.revertAll(id, v.revision);
    expect(again.ok).toBe(true);
    const nothing = await ep.revertAll(id, (await get(api, id)).revision);
    expect(nothing.ok).toBe(false);
  });
  it('keeps the paper size per composition, validates it, and leaves older ones without one', async () => {
    const { api, ep, id } = await setup();
    expect((await get(api, id)).format.block).not.toHaveProperty('paper');
    const ok = await ep.format(id, {
      expected_revision: 0,
      block: { paper: { size: 'a5', orientation: 'landscape' } },
    });
    expect(ok.ok).toBe(true);
    expect((await get(api, id)).format.block).toMatchObject({
      paper: { size: 'a5', orientation: 'landscape' },
    });
    await ep.format(id, { expected_revision: 1, block: { paper: { size: 'letter' } } });
    expect((await get(api, id)).format.block).toMatchObject({
      paper: { size: 'letter', orientation: 'portrait' },
    });
    for (const bad of [
      { size: 'a0' },
      { size: 'a4', orientation: 'square' },
      { orientation: 'portrait' },
    ]) {
      const r = await ep.format(id, { expected_revision: 2, block: { paper: bad } });
      expect(r.ok, JSON.stringify(bad)).toBe(false);
    }
    unwrap(await api.undoVariant(id));
    expect((await get(api, id)).format.block).toMatchObject({ paper: { size: 'a5' } });
    await ep.format(id, { expected_revision: 3, block: { paper: null } });
    expect((await get(api, id)).format.block).not.toHaveProperty('paper');
  });
  it('POS overrides change the token tag, and cycling uses it', async () => {
    const { api, ep, id } = await setup();
    const before = unwrap(await api.tagVariant(id)).tokens.find((t) => t.text === 'lantern')!;
    const other = before.pos === 'VERB' ? 'NOUN' : 'VERB';
    const r = await ep.posOverride(id, before.char_start, other, 0);
    expect(r.ok).toBe(true);
    const after = unwrap(await api.tagVariant(id)).tokens.find((t) => t.text === 'lantern')!;
    expect(after.pos).toBe(other);
    expect(after).toMatchObject({ pos_override: true, auto_pos: before.pos });
    expect((await get(api, id)).pos_overrides).toHaveLength(1);
    const clear = await ep.posOverride(id, before.char_start, null);
    expect(clear.ok).toBe(true);
    expect((await get(api, id)).pos_overrides).toHaveLength(0);
  });
});
