import './dom';
import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Select } from '../../../src/ui';

const LONG = 'A very long saved group name that is a whole paragraph of text '.repeat(6);

describe('Select', () => {
  it('keeps a long value on one line in an ellipsis box and shows it in full on hover', () => {
    render(
      <Select
        label="Saved group"
        value="g"
        onValueChange={() => undefined}
        options={[{ value: 'g', label: LONG }]}
      />,
    );
    const trigger = screen.getByRole('combobox', { name: 'Saved group' });
    expect(trigger.getAttribute('title')).toBe(LONG);
    const value = trigger.querySelector('.sp-select__value')!;
    expect(value.textContent).toBe(LONG);
    expect(trigger.className).toContain('sp-select');
  });

  it('shows the placeholder when nothing is chosen', () => {
    render(
      <Select
        label="Database"
        value=""
        placeholder="Choose a database"
        onValueChange={() => undefined}
        options={[{ value: 'a', label: 'A' }]}
      />,
    );
    expect(screen.getByRole('combobox', { name: 'Database' }).textContent).toContain(
      'Choose a database',
    );
  });

  it('draws two-line options: the label, then a description line, each on its own line', async () => {
    function Harness() {
      const [v, setV] = useState('');
      return (
        <Select
          label="Saved group"
          value={v}
          placeholder="Choose"
          onValueChange={setV}
          options={[
            { value: 'a', label: 'Rain set', description: 'Weather · rain · 10 passages' },
            { value: 'b', label: 'Plain' },
          ]}
        />
      );
    }
    render(<Harness />);
    await userEvent.click(screen.getByRole('combobox', { name: 'Saved group' }));
    const two = await screen.findByRole('option', { name: /Rain set/ });
    expect(two.querySelector('.sp-select__label')!.textContent).toBe('Rain set');
    expect(two.querySelector('.sp-select__meta')!.textContent).toBe('Weather · rain · 10 passages');
    expect(two.className).toContain('sp-select__item--two');
    const one = screen.getByRole('option', { name: 'Plain' });
    expect(one.querySelector('.sp-select__meta')).toBeNull();
    // choosing the two-line option puts only its label in the trigger
    await userEvent.click(two);
    const trigger = screen.getByRole('combobox', { name: 'Saved group' });
    expect(within(trigger).queryByText(/10 passages/)).toBeNull();
    expect(trigger.querySelector('.sp-select__value')!.textContent).toBe('Rain set');
  });
});
