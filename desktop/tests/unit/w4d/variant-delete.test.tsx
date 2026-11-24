// Wave 4, package D (item 12): deleting a variant follows the app's convention (move to Trash, Undo for 8 seconds).
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TextsScreen } from '../../../src/features/texts/TextsScreen';
import { ActiveProjectProvider, prefsStore, DEFAULT_PREFS_FOR_TESTS } from '../../../src/shell';
import { setup } from '../library/harness';

let restore: () => void = () => undefined;
beforeEach(() => prefsStore.set({ ...DEFAULT_PREFS_FOR_TESTS }));
afterEach(() => {
  restore();
  document.body.style.pointerEvents = '';
  prefsStore.set({ ...DEFAULT_PREFS_FOR_TESTS });
});

describe('deleting a variant', () => {
  it('moves it to Trash with an Undo, and Undo brings it back', async () => {
    const user = userEvent.setup();
    const ctx = setup(
      <ActiveProjectProvider>
        <TextsScreen />
      </ActiveProjectProvider>,
    );
    restore = ctx.restore;
    await screen.findAllByRole('row');
    const withVariant = ctx.engine.texts.find((t) => t.variant_ids.length > 0)!;
    const variant = ctx.engine.variantStore.get(withVariant.variant_ids[0]!)!;
    await user.click(
      (
        await screen.findByText(withVariant.title, { selector: '.sp-row__title' })
      ).closest<HTMLElement>('[role=gridcell]')!,
    );
    const insp = await screen.findByTestId('inspector-text');
    await user.click(within(insp).getByRole('button', { name: `Delete ${variant.name}` }));
    const undo = await screen.findByRole('button', { name: 'Undo' });
    expect(screen.getByText(new RegExp(`Moved “${variant.name}” to Trash`))).toBeTruthy();
    await waitFor(() =>
      expect(within(insp).queryByRole('button', { name: `Delete ${variant.name}` })).toBeNull(),
    );
    await user.click(undo);
    await waitFor(() =>
      expect(within(insp).getByRole('button', { name: `Delete ${variant.name}` })).toBeTruthy(),
    );
  });
});
