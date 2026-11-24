// @vitest-environment node
// GET /v2/variants/:id?revision=N: the variant as it was right after revision N.
import { describe, expect, it } from 'vitest';
import { unwrap } from '../../src/api/client';
import { directMockApi } from '../contract/helpers';

async function setup() {
  const { api, engine } = directMockApi();
  const v = [...engine.variantStore.values()].find((x) => x.current_text.length > 40)!;
  const r0 = v.revision;
  const text0 = v.current_text;
  const edit = async (replacement: string) => {
    const now = unwrap(await api.getVariant(v.id)).variant;
    return unwrap(
      await api.editVariant(v.id, {
        expected_revision: now.revision,
        char_start: 0,
        char_end: 3,
        replacement,
      }),
    ).variant;
  };
  return { api, v, r0, text0, edit };
}

describe('mock: variant at a revision', () => {
  it('replays older revisions and the current one', async () => {
    const { api, v, r0, text0, edit } = await setup();
    const r1 = (await edit('AAA')).revision;
    const r2 = (await edit('BBB')).revision;
    const at0 = unwrap(await api.getVariantAt(v.id, r0)).variant;
    expect(at0.revision).toBe(r0);
    expect(at0.current_text).toBe(text0);
    const at1 = unwrap(await api.getVariantAt(v.id, r1)).variant;
    expect(at1.revision).toBe(r1);
    expect(at1.current_text.startsWith('AAA')).toBe(true);
    const at2 = unwrap(await api.getVariantAt(v.id, r2)).variant;
    expect(at2.current_text.startsWith('BBB')).toBe(true);
    expect(unwrap(await api.getVariant(v.id)).variant.current_text).toBe(at2.current_text);
  });

  it('refuses a revision the variant never reached, and a malformed one', async () => {
    const { api, v, r0 } = await setup();
    const far = await api.getVariantAt(v.id, r0 + 50);
    expect(far.ok).toBe(false);
    if (!far.ok) expect([far.status, far.error.code]).toEqual([404, 'revision_not_found']);
    const bad = await api.getVariantAt(v.id, -1);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect([bad.status, bad.error.code]).toEqual([422, 'invalid_request']);
    const gone = await api.getVariantAt('var_nope', 0);
    expect(gone.ok).toBe(false);
    if (!gone.ok) expect(gone.status).toBe(404);
  });
});
