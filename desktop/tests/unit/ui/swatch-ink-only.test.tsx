import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SwatchPicker } from '../../../src/ui';

describe('SwatchPicker in riso mode', () => {
  it('has no hex field and says why in one line', () => {
    render(<SwatchPicker value="#0078bf" inkOnly onChange={() => undefined} />);
    expect(screen.queryByLabelText('Hex colour')).toBeNull();
    expect(screen.getByText(/Riso prints only your inks/)).toBeTruthy();
  });
  it('shows the hex field and no note otherwise', () => {
    render(<SwatchPicker value="#0078bf" onChange={() => undefined} />);
    expect(screen.getByLabelText('Hex colour')).toBeTruthy();
    expect(screen.queryByText(/Riso prints only your inks/)).toBeNull();
  });
});
