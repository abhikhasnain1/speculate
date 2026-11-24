import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MockEngine } from '../../../src/mock/engine';
import {
  chordMatches,
  getCommands,
  parseChord,
  registerCommands,
  runCommand,
} from '../../../src/shell/commands';
import { filterCommands, matchScore } from '../../../src/shell/CommandPalette';
import { dropTarget, handleDrop } from '../../../src/shell/DropOverlay';
import { emitShellEvent, onShellEvent, resetShellEvents } from '../../../src/shell/events';
import { NAV_GROUPS, NAV_PINNED, NAV_TOP, isActivePath, spaceFor } from '../../../src/shell/nav';
import { DEFAULT_PREFS, nearestZoom, prefsStore } from '../../../src/shell/prefs';
import { shouldResume, windowTitle } from '../../../src/shell/Shell';
import { routeFor } from '../../../src/shell/api';

const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init);

describe('chords', () => {
  it('parses Mod+K and matches Ctrl and Meta', () => {
    const c = parseChord('Mod+K');
    expect(c).toMatchObject({ mod: true, shift: false, key: 'k' });
    expect(chordMatches(key({ key: 'k', ctrlKey: true }), c)).toBe(true);
    expect(chordMatches(key({ key: 'k', metaKey: true }), c)).toBe(true);
    expect(chordMatches(key({ key: 'k' }), c)).toBe(false);
    expect(chordMatches(key({ key: 'K', ctrlKey: true, shiftKey: true }), c)).toBe(false);
  });
  it('ignores shift for symbol keys such as ? and matches punctuation chords', () => {
    expect(chordMatches(key({ key: '?', shiftKey: true }), parseChord('?'))).toBe(true);
    expect(chordMatches(key({ key: '\\', ctrlKey: true }), parseChord('Mod+\\'))).toBe(true);
    expect(chordMatches(key({ key: ',', ctrlKey: true }), parseChord('Mod+,'))).toBe(true);
    expect(
      chordMatches(key({ key: 'F', ctrlKey: true, shiftKey: true }), parseChord('Mod+Shift+F')),
    ).toBe(true);
  });
});

describe('command registry', () => {
  it('registers, overrides by id (later wins) and unregisters', () => {
    const run = vi.fn();
    const off1 = registerCommands('a', [{ id: 'x', title: 'Shell X', run: () => undefined }]);
    const off2 = registerCommands('b', [{ id: 'x', title: 'Screen X', run }]);
    expect(getCommands().find((c) => c.id === 'x')?.title).toBe('Screen X');
    runCommand(getCommands().find((c) => c.id === 'x')!);
    expect(run).toHaveBeenCalled();
    off2();
    expect(getCommands().find((c) => c.id === 'x')?.title).toBe('Shell X');
    off1();
    expect(getCommands().find((c) => c.id === 'x')).toBeUndefined();
  });
  it('does not run a command that carries a disabledReason', () => {
    const run = vi.fn();
    runCommand({ id: 'd', title: 'D', disabledReason: 'No', run });
    expect(run).not.toHaveBeenCalled();
  });
  it('remembers recent commands, newest first, capped', () => {
    prefsStore.set({ recentCommandIds: [] });
    for (let i = 0; i < 12; i++) runCommand({ id: `c${i}`, title: 'c', run: () => undefined });
    runCommand({ id: 'c3', title: 'c', run: () => undefined });
    const ids = prefsStore.get().recentCommandIds;
    expect(ids[0]).toBe('c3');
    expect(ids).toHaveLength(8);
  });
  it('never lists the palette itself under recent commands', () => {
    prefsStore.set({ recentCommandIds: [] });
    const run = vi.fn();
    runCommand({ id: 'view.palette', title: 'Command palette', run });
    runCommand({ id: 'view.search', title: 'Search', run });
    expect(run).toHaveBeenCalledTimes(2);
    expect(prefsStore.get().recentCommandIds).toEqual([]);
  });
  it('gives Compose its own rail icon, distinct from Texts', () => {
    const icons = NAV_GROUPS.flatMap((g) => g.items).map((i) => i.icon);
    expect(new Set(icons).size).toBe(icons.length);
  });
});

describe('palette filtering', () => {
  const cmds = [
    { id: 'a', title: 'Go to Sources', section: 'Navigate', run: () => undefined },
    { id: 'b', title: 'Import sources…', section: 'New', keywords: ['epub'], run: () => undefined },
    { id: 'c', title: 'Switch theme', run: () => undefined },
  ];
  it('scores prefix above substring above subsequence', () => {
    expect(matchScore('sw', 'Switch theme')).toBeGreaterThan(matchScore('theme', 'Switch theme'));
    expect(matchScore('stm', 'Switch theme')).toBeGreaterThan(0);
    expect(matchScore('zzz', 'Switch theme')).toBe(0);
  });
  it('matches keywords and puts recent commands first when the query is empty', () => {
    expect(filterCommands(cmds, 'epub', []).map((c) => c.id)).toEqual(['b']);
    expect(filterCommands(cmds, '', ['c']).map((c) => c.id)[0]).toBe('c');
  });
});

describe('shell events', () => {
  beforeEach(() => resetShellEvents());
  it('queues events until the first subscriber, then delivers live', () => {
    emitShellEvent('import-files', ['a.txt']);
    const got: string[][] = [];
    const off = onShellEvent('import-files', (p) => got.push(p));
    expect(got).toEqual([['a.txt']]);
    emitShellEvent('import-files', ['b.txt']);
    expect(got).toEqual([['a.txt'], ['b.txt']]);
    off();
    emitShellEvent('import-files', ['c.txt']);
    expect(got).toHaveLength(2);
  });
});

describe('drops', () => {
  beforeEach(() => resetShellEvents());
  it('sends image drops on a zine studio to add-images and everything else to Sources import', () => {
    expect(dropTarget('/zines/zine_1')).toBe('add-images');
    expect(dropTarget('/zines')).toBe('import-files');
    expect(dropTarget('/texts')).toBe('import-files');
    const images: string[][] = [];
    onShellEvent('add-images', (p) => images.push(p));
    handleDrop('/zines/zine_1', ['C:/a.png', 'C:/b.txt']);
    expect(images).toEqual([['C:/a.png']]);
    const files: string[][] = [];
    onShellEvent('import-files', (p) => files.push(p));
    handleDrop('/texts', ['C:/a.epub']);
    expect(files).toEqual([['C:/a.epub']]);
    expect(window.location.hash).toBe('#/sources?import=1');
  });
});

describe('navigation model', () => {
  it('has the planned groups and pinned items', () => {
    expect(NAV_GROUPS.map((g) => g.label)).toEqual(['Library', 'Write', 'Explore', 'Publish']);
    expect(NAV_GROUPS.flatMap((g) => g.items.map((i) => i.label))).toEqual([
      'Sources',
      'Collections',
      'Databases',
      'Texts',
      'Compose',
      'Observe',
      'Groups',
      'Zines',
    ]);
    expect(NAV_TOP.map((i) => i.label)).toEqual(['Projects']);
    expect(NAV_PINNED.map((i) => i.label)).toEqual(['Trash', 'Settings', 'Wiki']);
  });
  it('marks items active by prefix and names the space', () => {
    const compose = NAV_GROUPS[1]!.items[1]!;
    expect(isActivePath(compose, '/compose/txt_1')).toBe(true);
    expect(isActivePath(compose, '/composer')).toBe(false);
    expect(spaceFor('/compose/x')).toBe('Compose');
    expect(spaceFor('/observe/db')).toBe('Observe');
    expect(spaceFor('/')).toBe('Welcome');
  });
  it('builds the window title and resume decision', () => {
    expect(windowTitle('Salt poem', 'Compose')).toBe('Salt poem — Compose · Speculate');
    expect(windowTitle('Texts', 'Texts')).toBe('Texts · Speculate');
    expect(windowTitle(null, 'Observe')).toBe('Observe · Speculate');
    expect(shouldResume('/', false, '/texts')).toBe(true);
    expect(shouldResume('/', true, '/texts')).toBe(false);
    expect(shouldResume('/observe', false, '/texts')).toBe(false);
    expect(shouldResume('/', false, null)).toBe(false);
  });
  it('routes entities', () => {
    expect(routeFor('text', 't1')).toBe('/compose/t1');
    expect(routeFor('db', 'd1')).toBe('/observe/d1');
    expect(routeFor('zine', 'z1')).toBe('/zines/z1');
    expect(routeFor('variant', 'v1', { text_id: 't1' })).toBe('/compose/t1?variant=v1');
  });
});

describe('preferences', () => {
  it('snaps zoom to the nearest step and defaults sound to muted', () => {
    expect(nearestZoom(1.2)).toBe(1.25);
    expect(nearestZoom(0.5)).toBe(0.9);
    expect(DEFAULT_PREFS.soundMuted).toBe(true);
  });
});

describe('mock search and recents', () => {
  it('searches titles and tracks recents', () => {
    const engine = new MockEngine();
    const first = engine.sources[0]!;
    const word = first.title.split(' ')[0]!;
    const r = engine.handle('GET', `/v2/search?q=${encodeURIComponent(word)}`).body as {
      results: { kind: string; id: string }[];
    };
    expect(r.results.some((x) => x.kind === 'source' && x.id === first.id)).toBe(true);
    engine.handle('POST', '/v2/recents', { kind: 'source', id: first.id });
    const rec = engine.handle('GET', '/v2/recents').body as { recents: { id: string }[] };
    expect(rec.recents[0]?.id).toBe(first.id);
    expect((engine.handle('DELETE', '/v2/recents').body as { cleared: number }).cleared).toBe(1);
    expect(engine.handle('POST', '/v2/recents', { kind: 'source', id: 'nope' }).status).toBe(404);
  });
});
