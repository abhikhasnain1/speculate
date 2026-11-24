import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../../src/app/App';
import { matchPath, parseHash } from '../../src/app/router';

describe('hash router', () => {
  it('parses path and query', () => {
    const r = parseHash('#/compose/t1?variant=2');
    expect(r.path).toBe('/compose/t1');
    expect(r.query.get('variant')).toBe('2');
  });
  it('matches params', () => {
    expect(matchPath('/compose/:textId', '/compose/abc')).toEqual({ textId: 'abc' });
    expect(matchPath('/compose/:textId', '/other/abc')).toBeNull();
  });
  it('renders the placeholder shell', () => {
    render(<App />);
    expect(screen.getByTestId('shell')).toBeTruthy();
  });
});
