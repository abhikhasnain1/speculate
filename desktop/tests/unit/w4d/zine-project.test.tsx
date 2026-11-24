// Wave 4, package D (item B): a zine can be put in a project from its detail panel and from its right-click menu.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ZinesScreen } from '../../../src/features/zines/library/ZinesScreen';
import { ActiveProjectProvider, prefsStore, DEFAULT_PREFS_FOR_TESTS } from '../../../src/shell';
import { setup } from '../library/harness';

let restore: () => void = () => undefined;
beforeEach(() => prefsStore.set({ ...DEFAULT_PREFS_FOR_TESTS }));
afterEach(() => {
  restore();
  document.body.style.pointerEvents = '';
  localStorage.clear();
  prefsStore.set({ ...DEFAULT_PREFS_FOR_TESTS });
});

async function openZines() {
  const ctx = setup(
    <ActiveProjectProvider>
      <ZinesScreen />
    </ActiveProjectProvider>,
  );
  restore = ctx.restore;
  await waitFor(() => expect(document.querySelectorAll('.zcard').length).toBeGreaterThan(0));
  return ctx;
}

describe('zine into a project', () => {
  it('the detail panel has a Projects section with Add to project', async () => {
    const user = userEvent.setup();
    const ctx = await openZines();
    const card = document.querySelector<HTMLElement>('.zcard')!;
    await user.click(card);
    const insp = await screen.findByTestId('zine-inspector');
    const section = within(insp).getByTestId('project-membership');
    expect(within(section).getByText('Not in a project.')).toBeTruthy();
    await user.click(within(section).getByRole('button', { name: 'Add to project' }));
    const projects = await screen.findByRole('list', { name: 'Projects' });
    const first = within(projects).getAllByRole('button')[0]!;
    await user.click(first);
    await waitFor(() =>
      expect(screen.getByLabelText('Projects this belongs to').children.length).toBe(1),
    );
    const list = (await ctx.api.listProjects()) as unknown as {
      data: { projects: { items: { item_kind: string }[] }[] };
    };
    expect(list.data.projects.some((p) => p.items.some((i) => i.item_kind === 'zine'))).toBe(true);
  });

  it('the right-click menu has Add to project…, which asks which project', async () => {
    const user = userEvent.setup();
    const ctx = await openZines();
    const card = document.querySelector<HTMLElement>('.zcard')!;
    fireEvent.contextMenu(card);
    await user.click(await screen.findByRole('menuitem', { name: /Add to project…/ }));
    const dlg = await screen.findByRole('dialog', { name: 'Add to a project' });
    const choices = within(dlg).getByTestId('add-zine-to-project');
    const pick = within(choices).getAllByRole('button')[0]!;
    await user.click(pick);
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Add to a project' })).toBeNull(),
    );
    expect(await screen.findByText(/^Added to “/)).toBeTruthy();
    const list = (await ctx.api.listProjects()) as unknown as {
      data: { projects: { items: { item_kind: string }[] }[] };
    };
    expect(list.data.projects.some((p) => p.items.some((i) => i.item_kind === 'zine'))).toBe(true);
  });
});
