// F08 (type label once per Trash row) and F06 (restore many in one request).
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { TrashScreen } from '../../../src/features/trash/TrashScreen';
import { names, setup } from './harness';

let restore: () => void = () => undefined;
afterEach(() => {
  restore();
  document.body.style.pointerEvents = '';
});

async function openTrash() {
  const ctx = setup(<TrashScreen />);
  restore = ctx.restore;
  await screen.findByText(/Trash/);
  const ids = ctx.engine.sources.slice(0, 3).map((s) => s.id);
  await ctx.api.trashBulk(
    'delete',
    ids.map((id) => ({ kind: 'source', id })),
  );
  await act(async () => {
    await ctx.queryClient.invalidateQueries();
  });
  await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(3));
  return { ...ctx, ids };
}

describe('Trash rows', () => {
  it('name the kind once', async () => {
    await openTrash();
    const row = screen.getAllByRole('row')[0]!;
    expect(within(row).getAllByText('Source text')).toHaveLength(1);
    expect(row.querySelector('.sp-row__sub')).toBeNull();
  });

  it('restore a selection in one request', async () => {
    const ctx = await openTrash();
    const user = userEvent.setup();
    const cells = screen
      .getAllByRole('row')
      .map((r) => r.querySelector<HTMLElement>('[role=gridcell]')!);
    await user.click(cells[0]!);
    await user.keyboard('{Control>}');
    await user.click(cells[1]!);
    await user.click(cells[2]!);
    await user.keyboard('{/Control}');
    const multi = await screen.findByTestId('inspector-multi');
    await userEvent.setup().click(within(multi).getByRole('button', { name: 'Restore' }));
    await screen.findByText('Restored 3 items');
    expect(names(ctx.engine, 'POST', /\/trash\/bulk$/)).toHaveLength(2); // the setup delete and this restore
    expect(names(ctx.engine, 'POST', /\/restore$/)).toHaveLength(0);
  });
});
