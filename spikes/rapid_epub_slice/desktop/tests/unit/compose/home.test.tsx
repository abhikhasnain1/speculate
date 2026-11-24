import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { ComposeHome, recentCompositions } from '../../../src/features/compose/ui/ComposeHome';
import { useComposeTabs } from '../../../src/features/compose/session/tabs';
import type { TextDetail } from '../../../src/api/types';
import { setup } from '../library/harness';

let restore: () => void = () => undefined;
afterEach(() => {
  restore();
  document.body.style.pointerEvents = '';
  useComposeTabs.setState({ tabs: [] });
  sessionStorage.clear();
});

function open() {
  const ctx = setup(<ComposeHome />);
  restore = ctx.restore;
  return ctx;
}

describe('recentCompositions', () => {
  const v = (id: string, updated_at: string, deleted_at: string | null = null) =>
    ({ id, name: id, updated_at, deleted_at, group_name: null }) as never;
  it('lists live variants of every text, newest change first, up to the limit', () => {
    const texts = [
      { id: 't1', title: 'One', variants: [v('a', '2026-01-01'), v('gone', '2026-09-09', 'x')] },
      { id: 't2', title: 'Two', variants: [v('b', '2026-03-01'), v('c', '2026-02-01')] },
      undefined,
    ] as unknown as TextDetail[];
    expect(recentCompositions(texts).map((r) => r.variant.id)).toEqual(['b', 'c', 'a']);
    expect(recentCompositions(texts, 2)).toHaveLength(2);
  });
});

describe('Compose start page', () => {
  it('lists recent compositions with text, variant, bound group and last change', async () => {
    open();
    const row = (await screen.findAllByRole('button', { name: /Salt on the Windowsill/ }))[0]!;
    const rows = within(screen.getByRole('region', { name: 'Recent compositions' })).getAllByRole(
      'button',
    );
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/Rain pass/)).toBeTruthy();
    expect(screen.getByText(/group “Rain paragraphs”/)).toBeTruthy();
    expect(screen.getByText(/no group yet/)).toBeTruthy();
    await userEvent.click(row);
    expect(window.location.hash).toMatch(/^#\/compose\/[^?]+\?variant=/);
  });

  it('offers the open tabs to resume, and closes one', async () => {
    useComposeTabs.setState({ tabs: [{ textId: 'txt_x', title: 'Draft tab' }] });
    open();
    const sec = await screen.findByRole('region', { name: 'Open tabs' });
    await userEvent.click(within(sec).getByText('Draft tab').closest('button')!);
    expect(window.location.hash).toBe('#/compose/txt_x');
    await userEvent.click(within(sec).getByRole('button', { name: /Close the tab for Draft tab/ }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Open tabs' })).toBeNull());
  });

  it('opens a text from the searchable picker', async () => {
    const { engine } = open();
    await screen.findByTestId('compose-home');
    fireEvent.click(screen.getByRole('button', { name: 'Open a text…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Open a text in Compose' });
    await userEvent.type(within(dialog).getByRole('searchbox'), 'small');
    const rows = await within(dialog).findAllByRole('button', { name: /Small Hours/ });
    expect(within(dialog).queryByRole('button', { name: /Salt on the/ })).toBeNull();
    await userEvent.click(rows[0]!);
    expect(window.location.hash).toBe(`#/compose/${engine.texts[2]!.id}`);
  });

  it('has a New text button that starts the new-text flow', async () => {
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'New text' }));
    expect(window.location.hash).toBe('#/texts?new=1');
  });

  it('explains how to start when texts exist but none was composed on', async () => {
    const ctx = open();
    for (const t of ctx.engine.texts) t.variant_ids.length = 0;
    expect(await screen.findByText('No compositions yet')).toBeTruthy();
    expect(screen.getByText(/You have 3 texts/)).toBeTruthy();
  });

  it('has a helpful empty state for a new library', async () => {
    const ctx = open();
    await screen.findByRole('region', { name: 'Recent compositions' });
    ctx.engine.texts.length = 0;
    await act(async () => {
      await ctx.queryClient.invalidateQueries();
    });
    expect(await screen.findByText('Nothing to compose yet')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Find passages in Observe' })).toBeTruthy();
  });
});
