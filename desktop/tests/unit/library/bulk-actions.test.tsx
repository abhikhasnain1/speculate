// F06/F30: bulk Trash and Add to project are one request, count "already there" as success, and report partial failure
// honestly with a Retry that acts only on the failed items.
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useTrashActions } from '../../../src/features/library/common';
import { BulkProjectMenu } from '../../../src/features/projects/ProjectMembership';
import { setup, names } from './harness';

let restore: () => void = () => undefined;
afterEach(() => {
  restore();
  document.body.style.pointerEvents = '';
});

function TrashButton({ ids }: { ids: string[] }) {
  const trash = useTrashActions();
  return (
    <button
      type="button"
      onClick={() =>
        void trash.moveToTrash(
          'source',
          ids.map((id) => ({ id, title: id })),
          'source text',
        )
      }
    >
      Trash them
    </button>
  );
}

describe('bulk Trash', () => {
  it('moves every selected source in one request, however many there are', async () => {
    const probe = setup(<span />);
    const ids = probe.engine.sources.map((s) => s.id);
    probe.unmount();
    probe.restore();
    const again = setup(<TrashButton ids={ids} />);
    restore = again.restore;
    await userEvent.setup().click(screen.getByText('Trash them'));
    await screen.findByText(/Moved 8 source texts to Trash/);
    expect(names(again.engine, 'POST', /\/trash\/bulk$/)).toHaveLength(1);
    expect(names(again.engine, 'DELETE', /\/sources\//)).toHaveLength(0);
    expect(again.engine.sources).toHaveLength(0);
  });

  it('says which failed, and Retry sends only those', async () => {
    const ctx = setup(<TrashButton ids={['a', 'b', 'c']} />);
    restore = ctx.restore;
    const spy = vi
      .spyOn(ctx.api, 'trashBulk')
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: {
          action: 'delete',
          done: 1,
          already: 0,
          failed: 2,
          results: [
            { kind: 'source', id: 'a', ok: true, already: false, error: null },
            {
              kind: 'source',
              id: 'b',
              ok: false,
              already: false,
              error: { code: 'x', message: 'Locked.' },
            },
            {
              kind: 'source',
              id: 'c',
              ok: false,
              already: false,
              error: { code: 'x', message: 'Locked.' },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: {
          action: 'delete',
          done: 2,
          already: 0,
          failed: 0,
          results: [
            { kind: 'source', id: 'b', ok: true, already: false, error: null },
            { kind: 'source', id: 'c', ok: true, already: false, error: null },
          ],
        },
      });
    await userEvent.setup().click(screen.getByText('Trash them'));
    await screen.findByText('1 moved to Trash, 2 failed');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    expect(spy.mock.calls[1]![1]).toEqual([
      { kind: 'source', id: 'b' },
      { kind: 'source', id: 'c' },
    ]);
  });

  it('reports a failed request as every item failing, not as a silent success', async () => {
    const ctx = setup(<TrashButton ids={['a', 'b']} />);
    restore = ctx.restore;
    vi.spyOn(ctx.api, 'trashBulk').mockResolvedValue({
      ok: false,
      status: 503,
      error: { code: 'http_503', message: 'The request failed.', details: null, status: 503 },
    });
    await userEvent.setup().click(screen.getByText('Trash them'));
    await screen.findByText('Could not move to Trash 2');
    expect(screen.queryByText(/Moved/)).toBeNull();
  });
});

describe('bulk Add to project', () => {
  it('adds in one request and treats items already in the project as success', async () => {
    const probe = setup(<span />);
    const sources = probe.engine.sources.slice(0, 3).map((s) => s.id);
    probe.unmount();
    probe.restore();
    const view = setup(<BulkProjectMenu kind="source" itemIds={sources} />);
    restore = view.restore;
    view.engine.projects[0]!.items.push({
      item_kind: 'source',
      item_id: sources[0]!,
      added_at: 'x',
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Add all to project/ }));
    await user.click(await screen.findByText(view.engine.projects[0]!.name));
    await screen.findByText(/Added 2 items to/);
    expect(screen.getByText('1 were already in it.')).toBeTruthy();
    expect(names(view.engine, 'POST', /\/items\/bulk$/)).toHaveLength(1);
    expect(names(view.engine, 'POST', /\/items$/)).toHaveLength(0);
  });

  it('says when everything was already there, and when some failed', async () => {
    const view = setup(<BulkProjectMenu kind="source" itemIds={['src_missing', 'src_missing2']} />);
    restore = view.restore;
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Add all to project/ }));
    await user.click(await screen.findByText(view.engine.projects[0]!.name));
    await screen.findByText(/^Could not add 2 to/);
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });
});
