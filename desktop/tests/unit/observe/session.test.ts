import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_EXPLORER,
  EXPLORERS_MAX,
  observeRoute,
  parseObserveRoute,
  sanitiseCamera,
  sanitiseExplorer,
  sanitiseExplorers,
  sanitiseLastRoute,
  storableSpec,
} from '../../../src/features/observe/lib/session';
import { STORE_KEY, resetObserveStore, useObserveStore } from '../../../src/features/observe/store';

beforeEach(() => resetObserveStore());
afterEach(() => resetObserveStore());

describe('what is kept of a query', () => {
  it('keeps text, axis and arithmetic queries, and drops ones that name ids that change', () => {
    expect(storableSpec({ kind: 'text', text: 'rain' })).toEqual({ kind: 'text', text: 'rain' });
    expect(storableSpec({ kind: 'text', text: '  ' })).toBeNull();
    expect(storableSpec({ kind: 'region', level: 'fine', region: 3 } as never)).toBeNull();
    expect(storableSpec({ kind: 'examples', like: ['a'] } as never)).toBeNull();
    expect(storableSpec(null)).toBeNull();
    expect(storableSpec('rain' as never)).toBeNull();
  });
});

describe('the camera', () => {
  const ok = { layout: 'umap', q: [0, 0, 0, 2], target: [1, 2, 3], zoom: 4 };
  it('is normalised and clamped', () => {
    const c = sanitiseCamera(ok)!;
    expect(c.q).toEqual([0, 0, 0, 1]);
    expect(c.target).toEqual([1, 2, 3]);
    expect(sanitiseCamera({ ...ok, zoom: 1e30 })!.zoom).toBeLessThanOrEqual(1e9);
  });
  it('is refused when anything is off', () => {
    expect(sanitiseCamera({ ...ok, q: [0, 0, 0] })).toBeNull();
    expect(sanitiseCamera({ ...ok, q: [0, 0, 0, 0] })).toBeNull();
    expect(sanitiseCamera({ ...ok, target: [1, NaN, 3] })).toBeNull();
    expect(sanitiseCamera({ ...ok, zoom: 'big' })).toBeNull();
    expect(sanitiseCamera({ ...ok, layout: 4 })).toBeNull();
    expect(sanitiseCamera(null)).toBeNull();
  });
});

describe('an explorer read from storage', () => {
  it('is cleaned field by field', () => {
    const e = sanitiseExplorer({
      view: 'hologram',
      spec: { kind: 'text', text: 'sea' },
      topN: 5000,
      perSource: 'yes',
      filters: { 'meta:year': ['1950'], authors: 'x', tags: [] },
      must: { text: '  heart ', mode: 'phrase' },
      selectedId: 7,
      showRegions: true,
      showEdges: false,
      camera: { nonsense: true },
    })!;
    expect(e.view).toBe('3d');
    expect(e.spec).toEqual({ kind: 'text', text: 'sea' });
    expect(e.topN).toBe(100);
    expect(e.perSource).toBe(false);
    expect(e.filters).toEqual({ 'meta:year': ['1950'] });
    expect(e.must).toEqual({ text: 'heart', mode: 'phrase' });
    expect(e.selectedId).toBe('');
    expect(e.showRegions).toBe(true);
    expect(e.showEdges).toBe(false);
    expect(e.camera).toBeNull();
    expect(sanitiseExplorer(42)).toBeNull();
  });
  it('keeps only the newest few databases', () => {
    const raw = Object.fromEntries(
      Array.from({ length: EXPLORERS_MAX + 3 }, (_, i) => [`db${i}`, DEFAULT_EXPLORER]),
    );
    const kept = Object.keys(sanitiseExplorers(raw));
    expect(kept).toHaveLength(EXPLORERS_MAX);
    expect(kept[0]).toBe('db3');
  });
});

describe('the place Observe was left', () => {
  it('reads and writes routes', () => {
    expect(observeRoute({ mode: 'explore' })).toBe('/observe');
    expect(observeRoute({ dbId: 'edb_1', mode: 'explore' })).toBe('/observe/edb_1');
    expect(observeRoute({ dbId: 'edb_1', groupId: 'g1', mode: 'explore' })).toBe(
      '/observe/edb_1?group=g1',
    );
    expect(observeRoute({ dbId: 'edb_1', groupId: 'g1', mode: 'compare' })).toBe(
      '/observe/edb_1?mode=compare',
    );
    expect(parseObserveRoute('/observe/edb_1?group=g1')).toEqual({
      dbId: 'edb_1',
      groupId: 'g1',
      compare: false,
    });
    expect(parseObserveRoute('/observe?mode=compare')).toEqual({
      dbId: '',
      groupId: '',
      compare: true,
    });
  });
  it('accepts nothing but an Observe route', () => {
    expect(sanitiseLastRoute('/observe/edb_1')).toBe('/observe/edb_1');
    expect(sanitiseLastRoute('/observe?mode=compare')).toBe('/observe?mode=compare');
    for (const bad of [
      '/compose/t1',
      'https://evil.example/',
      '/observe/a/b',
      '/observe/a?x=1',
      5,
      null,
    ])
      expect(sanitiseLastRoute(bad)).toBe('');
  });
});

describe('the store keeps the session (version 3)', () => {
  it('writes it, and a version 2 store loads with an empty session', async () => {
    useObserveStore.getState().rememberRoute('/observe/edb_1');
    useObserveStore.getState().saveExplorer('edb_1', { view: '2d', selectedId: 'c9' });
    useObserveStore.getState().setFiltersOpen(true);
    const raw = JSON.parse(window.localStorage.getItem(STORE_KEY)!);
    expect(raw.version).toBe(3);
    expect(raw.state.lastRoute).toBe('/observe/edb_1');
    expect(raw.state.explorers.edb_1.view).toBe('2d');
    expect(raw.state.filtersOpen).toBe(true);
    window.localStorage.setItem(
      STORE_KEY,
      JSON.stringify({ version: 2, state: { cells: [], recents: {}, colourBy: 'source' } }),
    );
    await useObserveStore.persist.rehydrate();
    const s = useObserveStore.getState();
    expect(s.colourBy).toBe('source');
    expect(s.lastRoute).toBe('');
    expect(s.explorers).toEqual({});
    expect(s.filtersOpen).toBeNull();
  });
  it('drops damaged sessions on load, and forgets databases that are gone', async () => {
    window.localStorage.setItem(
      STORE_KEY,
      JSON.stringify({
        version: 3,
        state: {
          lastRoute: '/elsewhere',
          explorers: { a: DEFAULT_EXPLORER, b: 'bad' },
          filtersOpen: 'yes',
        },
      }),
    );
    await useObserveStore.persist.rehydrate();
    const s = useObserveStore.getState();
    expect(s.lastRoute).toBe('');
    expect(Object.keys(s.explorers)).toEqual(['a']);
    expect(s.filtersOpen).toBeNull();
    s.saveExplorer('c', { view: 'overview' });
    s.pruneExplorers(['c']);
    expect(Object.keys(useObserveStore.getState().explorers)).toEqual(['c']);
  });
});
