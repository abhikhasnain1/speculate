import '../ui/dom';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import { HashRouter } from '../../../src/app/router';
import {
  ScreenFrame,
  Shell,
  prefsStore,
  shellStore,
  DEFAULT_PREFS_FOR_TESTS,
} from '../../../src/shell';
import { NAV_GROUPS, NAV_PINNED, NAV_TOP } from '../../../src/shell/nav';
import { resetShellEvents } from '../../../src/shell/events';
import { directMockApi } from '../../contract/helpers';

function mount(hash = '#/texts') {
  window.location.hash = hash;
  const { api } = directMockApi();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <ApiProvider api={api} queryClient={qc}>
      <HashRouter>
        <Shell>
          <ScreenFrame header={{ title: 'Probe' }}>
            <div />
          </ScreenFrame>
        </Shell>
      </HashRouter>
    </ApiProvider>,
  );
}

beforeEach(() => {
  prefsStore.set({ ...DEFAULT_PREFS_FOR_TESTS });
  shellStore.set({ paletteOpen: false, shortcutsOpen: false, jobsOpen: false });
  resetShellEvents();
  window.localStorage.clear();
});
afterEach(() => {
  window.location.hash = '';
});

describe('sidebar spaces', () => {
  it('puts Projects first, Groups after Observe, and Compose on its own start page', () => {
    expect(NAV_TOP.map((i) => [i.label, i.to, i.icon, i.shortcut])).toEqual([
      ['Projects', '/projects', 'projects', 'Mod+9'],
    ]);
    const items = NAV_GROUPS.flatMap((g) => g.items);
    const explore = NAV_GROUPS.find((g) => g.id === 'explore')!;
    expect(explore.items.map((i) => i.label)).toEqual(['Observe', 'Groups']);
    expect(items.find((i) => i.id === 'groups')).toMatchObject({
      to: '/groups',
      shortcut: 'Mod+8',
    });
    expect(items.find((i) => i.id === 'compose')).toMatchObject({
      to: '/compose',
      shortcut: 'Mod+5',
    });
  });

  it('keeps Ctrl+1 to Ctrl+9 unique and in order', () => {
    const all = [...NAV_TOP, ...NAV_GROUPS.flatMap((g) => g.items), ...NAV_PINNED];
    const byKey = new Map(
      all.filter((i) => /^Mod\+\d$/.test(i.shortcut ?? '')).map((i) => [i.shortcut, i.id]),
    );
    expect([...byKey.keys()].sort()).toEqual([
      'Mod+1',
      'Mod+2',
      'Mod+3',
      'Mod+4',
      'Mod+5',
      'Mod+6',
      'Mod+7',
      'Mod+8',
      'Mod+9',
    ]);
    expect(byKey.get('Mod+1')).toBe('sources');
    expect(byKey.get('Mod+4')).toBe('texts');
    expect(byKey.get('Mod+6')).toBe('observe');
    expect(byKey.get('Mod+7')).toBe('zines');
  });

  it('shows Projects first, above the groups, and no project switcher', () => {
    mount();
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).queryByRole('button', { name: /^Project/ })).toBeNull();
    const projects = within(nav).getByTestId('rail-projects');
    const sources = within(nav).getByTestId('rail-sources');
    expect(
      projects.compareDocumentPosition(sources) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(projects.getAttribute('href')).toBe('#/projects');
    expect(within(nav).getByTestId('rail-compose').getAttribute('href')).toBe('#/compose');
    expect(within(nav).getByTestId('rail-groups').getAttribute('href')).toBe('#/groups');
  });

  it('opens Compose, Groups and Projects from Ctrl+5, Ctrl+8 and Ctrl+9', () => {
    // a remembered text must not hijack the shortcut (audit 25)
    prefsStore.set({ lastCompose: '/compose/txt_1' });
    mount();
    fireEvent.keyDown(window, { key: '5', ctrlKey: true });
    expect(window.location.hash).toBe('#/compose');
    fireEvent.keyDown(window, { key: '8', ctrlKey: true });
    expect(window.location.hash).toBe('#/groups');
    fireEvent.keyDown(window, { key: '9', ctrlKey: true });
    expect(window.location.hash).toBe('#/projects');
    fireEvent.keyDown(window, { key: '1', ctrlKey: true });
    expect(window.location.hash).toBe('#/sources');
  });

  it('adds Go to Groups, Go to Projects and Go to Compose to the palette', async () => {
    mount();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const dialog = await screen.findByRole('dialog');
    for (const t of ['Go to Groups', 'Go to Projects', 'Go to Compose'])
      expect(within(dialog).getByText(t)).toBeTruthy();
  });

  it('lists the shortcuts in the shortcut sheet', async () => {
    mount();
    shellStore.set({ shortcutsOpen: true });
    const list = await screen.findByTestId('shortcut-list');
    const section = within(list).getByRole('region', { name: 'Navigate' });
    for (const t of ['Go to Groups', 'Go to Projects', 'Go to Compose'])
      expect(within(section).getByText(t)).toBeTruthy();
  });

  it('marks the right item active on the new spaces', () => {
    mount('#/groups');
    expect(screen.getByTestId('rail-groups').getAttribute('aria-current')).toBe('page');
    expect(screen.getByTestId('rail-observe').getAttribute('aria-current')).toBeNull();
  });

  it('gives collapsed rail icons an accessible name', async () => {
    prefsStore.set({ railCollapsed: true });
    mount('#/compose');
    await waitFor(() =>
      expect(screen.getByTestId('rail-compose').getAttribute('aria-label')).toBe('Compose'),
    );
    expect(screen.getByTestId('rail-projects').getAttribute('aria-label')).toBe('Projects');
  });
});
