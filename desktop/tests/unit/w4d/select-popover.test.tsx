// Wave 4, package D (item 13): the Select's list closes on a choice, on Escape and on a click outside.
import '../ui/dom';
import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { Select } from '../../../src/ui';

afterEach(() => {
  document.body.style.pointerEvents = '';
});

function Harness() {
  const [v, setV] = useState('a');
  return (
    <div>
      <button type="button">outside</button>
      <Select
        label="Database or saved group"
        value={v}
        onValueChange={setV}
        options={[
          { value: 'a', label: 'Poems' },
          { value: 'b', label: 'Science fiction' },
        ]}
      />
    </div>
  );
}
const trigger = () => screen.getByRole('combobox', { name: 'Database or saved group' });

describe('Select as a popover', () => {
  it('closes when a choice is made, and shows the choice', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(trigger());
    await user.click(await screen.findByRole('option', { name: 'Science fiction' }));
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    expect(trigger().textContent).toContain('Science fiction');
  });
  it('closes on Escape', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(trigger());
    await screen.findByRole('listbox');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
  });
  it('closes on a click outside', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(trigger());
    await screen.findByRole('listbox');
    fireEvent.pointerDown(document.body);
    fireEvent.pointerUp(document.body);
    fireEvent.click(document.body);
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
  });
  it('closes on the press itself, before any pointer move or release', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(trigger());
    await screen.findByRole('listbox');
    fireEvent.pointerDown(screen.getByText('outside'));
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
  });
});
