import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../src/app/App';
import { ROUTES, matchRoute } from '../../src/app/routes';

afterEach(() => {
  window.location.hash = '';
});

describe('route table', () => {
  it('has a route for every screen', () => {
    expect(ROUTES.map((r) => r.pattern)).toEqual([
      '/',
      '/sources',
      '/texts',
      '/collections',
      '/databases',
      '/projects',
      '/groups',
      '/trash',
      '/settings',
      '/compose',
      '/compose/:textId',
      '/observe',
      '/observe/:dbId',
      '/zines',
      '/zines/:id',
      '/print/zine/:id',
      '/wiki',
      '/wiki/:slug',
      '/kit',
    ]);
  });

  it.each([
    ['/', 'welcome', {}],
    ['/compose', 'compose-home', {}],
    ['/groups', 'groups', {}],
    ['/compose/txt_1', 'compose', { textId: 'txt_1' }],
    ['/observe/edb_1', 'observe-db', { dbId: 'edb_1' }],
    ['/zines/zine_1', 'zine', { id: 'zine_1' }],
    ['/print/zine/zine_1', 'print-zine', { id: 'zine_1' }],
  ])('matches %s', (path, id, params) => {
    const m = matchRoute(path);
    expect(m?.def.id).toBe(id);
    expect(m?.params).toEqual(params);
  });

  it('does not match unknown paths', () => {
    expect(matchRoute('/nope')).toBeNull();
  });

  it('wires every screen route to a feature module (no placeholders)', () => {
    const files = Object.keys(import.meta.glob('../../src/features/*/routes/*.tsx')).map((k) =>
      k.replace(/^.*\/routes\//, '').replace(/\.tsx$/, ''),
    );
    const expected = ROUTES.map((r) => r.id).filter((id) => id !== 'kit');
    const missing = expected.filter((id) => !files.includes(id));
    expect(missing).toEqual([]);
  });

  it('shows not-found for unknown routes', () => {
    window.location.hash = '#/nope';
    render(<App />);
    expect(screen.getByTestId('screen-not-found')).toBeTruthy();
  });
});
