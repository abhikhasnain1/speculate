// @vitest-environment node
// POST /v2/variants/:id/redo in the mock: it follows the engine (engine/tests/v2/test_compose.py).
import { describe, expect, it } from 'vitest';
import { unwrap } from '../../src/api/client';
import { directMockApi } from '../contract/helpers';

describe('mock: redo', () => {
  it('puts back undone edits in order, and new work ends the redo line', async () => {
    const { api, engine } = directMockApi();
    const v = [...engine.variantStore.values()].find((x) => x.current_text.length > 40)!;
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
    const rev = async () => unwrap(await api.getVariant(v.id)).variant;
    expect((await rev()).can_redo).toBeFalsy();
    const r = await api.redoVariant(v.id);
    expect(r.ok).toBe(false);
    const a = await edit('AAA');
    const b = await edit('BBBB');
    unwrap(await api.undoVariant(v.id));
    unwrap(await api.undoVariant(v.id));
    expect((await rev()).current_text).toBe(text0);
    expect((await rev()).can_redo).toBe(true);
    const r1 = unwrap(await api.redoVariant(v.id)).variant;
    expect(r1.current_text).toBe(a.current_text);
    expect(r1.can_redo).toBe(true);
    const r2 = unwrap(await api.redoVariant(v.id)).variant;
    expect(r2.current_text).toBe(b.current_text);
    expect(r2.can_redo).toBe(false);
    // the redone change can be undone again
    expect(unwrap(await api.undoVariant(v.id)).variant.current_text).toBe(a.current_text);
    const log = unwrap(await api.variantChanges(v.id)).changes;
    expect(log.map((c) => c.kind).slice(-5)).toEqual(['undo', 'undo', 'redo', 'redo', 'undo']);
    // new work ends the redo line
    await edit('CC');
    expect((await rev()).can_redo).toBe(false);
    expect((await api.redoVariant(v.id)).ok).toBe(false);
  });
});
