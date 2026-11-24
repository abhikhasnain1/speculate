// F16: Enter in a new-field box of the details panel adds the field, as the + Add button does.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { SourcesScreen } from '../../../src/features/sources/SourcesScreen';
import { setup } from './harness';

let restore: () => void = () => undefined;
afterEach(() => restore());

describe('Sources details: metadata (F16)', () => {
  it('Enter in the Value box adds the field and clears the boxes', async () => {
    const ctx = setup(<SourcesScreen />);
    restore = ctx.restore;
    await screen.findByText('Salt Atlas', { selector: '.sp-row__title' });
    fireEvent.click(
      screen
        .getByText('Salt Atlas', { selector: '.sp-row__title' })
        .closest<HTMLElement>('[role=gridcell]')!,
    );
    const insp = await screen.findByTestId('inspector-source');
    const field = within(insp).getByRole('textbox', { name: 'New field name' });
    const value = within(insp).getByRole('textbox', { name: 'New field value' });
    fireEvent.change(field, { target: { value: 'decade' } });
    fireEvent.change(value, { target: { value: '1950s' } });
    value.focus();
    await userEvent.setup().keyboard('{Enter}');
    await waitFor(() =>
      expect(ctx.engine.sources.find((s) => s.title === 'Salt Atlas')!.metadata).toMatchObject({
        decade: '1950s',
      }),
    );
    expect((value as HTMLInputElement).value).toBe('');
    expect((field as HTMLInputElement).value).toBe('');
  });

  it('Enter with no field name adds nothing', async () => {
    const ctx = setup(<SourcesScreen />);
    restore = ctx.restore;
    await screen.findByText('Salt Atlas', { selector: '.sp-row__title' });
    fireEvent.click(
      screen
        .getByText('Salt Atlas', { selector: '.sp-row__title' })
        .closest<HTMLElement>('[role=gridcell]')!,
    );
    const insp = await screen.findByTestId('inspector-source');
    const value = within(insp).getByRole('textbox', { name: 'New field value' });
    fireEvent.change(value, { target: { value: '1950s' } });
    value.focus();
    await userEvent.setup().keyboard('{Enter}');
    expect((value as HTMLInputElement).value).toBe('1950s');
    expect(ctx.engine.requests.filter((r) => r.method === 'PATCH')).toHaveLength(0);
  });
});
