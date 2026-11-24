// Wave 4, package D (item 7): in "Review imported texts", an edited title or author shows in the row's labels at once.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ImportHost, openImport, useImportStore } from '../../../src/features/sources/ImportSheet';
import { resetShellEvents } from '../../../src/shell/events';
import { setup } from '../library/harness';

let restore: () => void = () => undefined;
beforeEach(() => {
  resetShellEvents();
  useImportStore.getState().close();
});
afterEach(() => {
  restore();
  document.body.style.pointerEvents = '';
});

describe('Review imported texts', () => {
  it('refreshes the row labels after a title and an author are edited', async () => {
    const user = userEvent.setup();
    const ctx = setup(<ImportHost />);
    restore = ctx.restore;
    openImport({ paths: ['C:/lib/new/Wanderer.txt'] });
    await screen.findByTestId('import-sheet');
    await user.click(await screen.findByRole('button', { name: 'Import' }));
    const list = await screen.findByRole('list', { name: 'Imported texts' }, { timeout: 4000 });
    await user.click(within(list).getByRole('button', { name: /^Title of .*Edit$/ }));
    const input = await within(list).findByRole('textbox', { name: /^Title of / });
    await user.clear(input);
    await user.type(input, 'Brand New Title{Enter}');
    // The labels of the row now name the saved title.
    await waitFor(() =>
      expect(
        within(list).getByRole('button', {
          name: 'Title of Brand New Title: Brand New Title. Edit',
        }),
      ).toBeTruthy(),
    );
    await user.click(
      within(list).getByRole('button', { name: 'Authors of Brand New Title: empty. Edit' }),
    );
    const au = await within(list).findByRole('textbox', { name: 'Authors of Brand New Title' });
    await user.type(au, 'Ada Lovelace{Enter}');
    await waitFor(() =>
      expect(
        within(list).getByRole('button', {
          name: 'Authors of Brand New Title: Ada Lovelace. Edit',
        }),
      ).toBeTruthy(),
    );
    // Editing the title again starts from the saved one.
    await user.click(
      within(list).getByRole('button', { name: 'Title of Brand New Title: Brand New Title. Edit' }),
    );
    expect(
      (within(list).getByRole('textbox', { name: 'Title of Brand New Title' }) as HTMLInputElement)
        .value,
    ).toBe('Brand New Title');
  });
});
