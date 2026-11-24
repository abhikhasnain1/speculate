import './dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Select } from '../../../src/ui';

const LONG =
  'An unusually long option name that a narrow list would otherwise cut with an ellipsis';
const options = [
  { value: 'a', label: LONG, description: 'second line of detail that is also rather long indeed' },
  { value: 'b', label: 'Short' },
];

describe('Select wrap', () => {
  it('is off by default: nothing about other screens changes', async () => {
    render(<Select label="Pick" value="a" options={options} onValueChange={() => undefined} />);
    const trigger = screen.getByRole('combobox', { name: 'Pick' });
    expect(trigger.className).not.toContain('sp-select--wrap');
    await userEvent.click(trigger);
    expect(document.querySelector('.sp-select__content--wrap')).toBeNull();
  });
  it('wrap lets the field and the list show the whole name', async () => {
    render(
      <Select wrap label="Pick" value="a" options={options} onValueChange={() => undefined} />,
    );
    const trigger = screen.getByRole('combobox', { name: 'Pick' });
    expect(trigger.className).toContain('sp-select--wrap');
    await userEvent.click(trigger);
    expect(document.querySelector('.sp-select__content--wrap')).toBeTruthy();
    expect(screen.getAllByText(LONG).length).toBeGreaterThan(0);
  });
  it('wrapList wraps the list only', async () => {
    render(
      <Select wrapList label="Pick" value="b" options={options} onValueChange={() => undefined} />,
    );
    const trigger = screen.getByRole('combobox', { name: 'Pick' });
    expect(trigger.className).not.toContain('sp-select--wrap');
    await userEvent.click(trigger);
    expect(document.querySelector('.sp-select__content--wrap')).toBeTruthy();
  });
});
