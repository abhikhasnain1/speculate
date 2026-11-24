// @vitest-environment node
// Text changes move page breaks exactly like the engine (text_ops.VariantState.apply).
import { describe, expect, it } from 'vitest';
import { unwrap } from '../../src/api/client';
import { directMockApi } from '../contract/helpers';

async function setup(breaks: number[]) {
  const { api, engine } = directMockApi();
  const v = [...engine.variantStore.values()].find((x) => x.current_text.length > 95)!;
  const rev = async () => unwrap(await api.getVariant(v.id)).variant;
  if (JSON.stringify(v.page_breaks) !== JSON.stringify(breaks)) {
    unwrap(await api.setPageBreaks(v.id, (await rev()).revision, breaks));
  }
  const edit = async (cs: number, ce: number, replacement: string) =>
    unwrap(
      await api.editVariant(v.id, {
        expected_revision: (await rev()).revision,
        char_start: cs,
        char_end: ce,
        replacement,
      }),
    ).variant;
  return { api, v, rev, edit };
}

describe('mock: page breaks follow text edits', () => {
  it('typing at the end of page 1 grows page 1 and moves later breaks', async () => {
    const { edit } = await setup([20, 60]);
    const out = await edit(20, 20, ' more words');
    expect(out.page_breaks).toEqual([20, 71]);
    expect(out.pages[0]).toMatchObject({ char_start: 0, char_end: 20 });
  });

  it('edits before a break shift it, edits after leave it', async () => {
    const { edit } = await setup([20, 60]);
    expect((await edit(5, 8, 'abcdef')).page_breaks).toEqual([23, 63]);
    expect((await edit(80, 82, 'x')).page_breaks).toEqual([23, 63]);
  });

  it('an edit ending exactly at a break keeps the break after the replacement', async () => {
    const { edit } = await setup([20, 60]);
    expect((await edit(10, 20, 'ab')).page_breaks).toEqual([12, 52]);
  });

  it('a break inside a replaced span lands at the end of the replacement', async () => {
    const { edit } = await setup([20, 60]);
    expect((await edit(15, 30, 'xy')).page_breaks).toEqual([17, 47]);
  });

  it('a deletion that collapses a break onto the start of the text drops it', async () => {
    const { edit } = await setup([20, 60]);
    expect((await edit(0, 40, '')).page_breaks).toEqual([20]);
  });

  it('breaks stay strictly inside the text and are deduplicated', async () => {
    const { v, edit } = await setup([20, 25]);
    expect((await edit(10, 30, '')).page_breaks).toEqual([10]);
    expect(v.page_breaks.every((b) => b > 0 && b < v.current_text.length)).toBe(true);
  });

  it('undo restores the breaks, and revision reads return the breaks as of that revision', async () => {
    const { api, v, rev, edit } = await setup([20, 60]);
    const r0 = (await rev()).revision;
    const r1 = (await edit(20, 20, ' more words')).revision;
    expect(unwrap(await api.getVariantAt(v.id, r0)).variant.page_breaks).toEqual([20, 60]);
    expect(unwrap(await api.getVariantAt(v.id, r1)).variant.page_breaks).toEqual([20, 71]);
    const undone = unwrap(await api.undoVariant(v.id)).variant;
    expect(undone.page_breaks).toEqual([20, 60]);
    expect(undone.pages[1]).toMatchObject({ char_start: 20, char_end: 60 });
  });
});
