// "Save as variant" is a whole copy (marks, sources, history), and the zine's composition picker pins the newest
// version even when its list is a moment old. The mock engine copies the way the real engine does.
import '../ui/dom';
import { QueryClient } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { unwrap } from '../../../src/api';
import { ApiProvider } from '../../../src/api/provider';
import type { Mark } from '../../../src/api/types';
import { CompositionPicker } from '../../../src/features/zines/studio/SourcePicker';
import { directMockApi } from '../../contract/helpers';

const withoutIds = (marks: readonly Mark[]) =>
  marks.map((m) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== 'change_id')));

describe('Save as variant (mock engine)', () => {
  it('copies the marks, the change log and the themes under new ids', async () => {
    const { api } = directMockApi();
    const t = unwrap(
      await api.createText({ title: 'Owl', text: 'There was an orchard here, an old one.' }),
    ).text;
    const v = unwrap(await api.createVariant(t.id, {})).variant;
    const word = unwrap(await api.tagVariant(v.id)).tokens.find((k) => k.text === 'orchard')!;
    unwrap(
      await api.cycleVariant(v.id, {
        expected_revision: 0,
        char_start: word.char_start,
        char_end: word.char_end,
        group_id: 'grp_mock_rain',
        direction: 'next',
      }),
    );
    unwrap(await api.patchVariant(v.id, { mark_theme: 'cite_sup', passage_theme: 'trail' }));
    const made = unwrap(
      await api.createVariant(t.id, { parent_variant_id: v.id, name: 'copy' }),
    ).variant;
    const p = unwrap(await api.getVariant(v.id)).variant;
    const c = unwrap(await api.getVariant(made.id)).variant;
    expect(c.id).not.toBe(p.id);
    expect(c.current_text).toBe(p.current_text);
    expect(c.revision).toBe(p.revision);
    expect([c.mark_theme, c.passage_theme]).toEqual([p.mark_theme, p.passage_theme]);
    expect(c.marks.length).toBeGreaterThan(0);
    expect(withoutIds(c.marks)).toEqual(withoutIds(p.marks));
    const pc = unwrap(await api.variantChanges(p.id)).changes;
    const cc = unwrap(await api.variantChanges(c.id)).changes;
    expect(cc.map((x) => [x.kind, x.before, x.after, x.chunk_id])).toEqual(
      pc.map((x) => [x.kind, x.before, x.after, x.chunk_id]),
    );
    expect(cc.every((x) => x.variant_id === c.id)).toBe(true);
    const parentIds = new Set(pc.map((x) => x.id));
    expect(cc.some((x) => parentIds.has(x.id))).toBe(false);
  });
});

describe('the composition picker', () => {
  it('pins the newest revision, not the one its list showed', async () => {
    const { api, engine } = directMockApi();
    const target = [...engine.variantStore.values()][0]!;
    const text = engine.texts.find((t) => t.id === target.text_id)!;
    const listed = target.revision;
    const onPick = vi.fn();
    render(
      <ApiProvider api={api} queryClient={new QueryClient()}>
        <CompositionPicker value={null} onPick={onPick} />
      </ApiProvider>,
    );
    await userEvent.click(screen.getByTestId('composition-picker'));
    await userEvent.click(await screen.findByRole('button', { name: new RegExp(text.title) }));
    const row = await screen.findByRole('button', { name: new RegExp(target.name) });
    // Compose saves after the list was read: the variant moves on before the click
    target.revision = listed + 3;
    await userEvent.click(row);
    await vi.waitFor(() => expect(onPick).toHaveBeenCalledWith(target.id, listed + 3));
  });
});
