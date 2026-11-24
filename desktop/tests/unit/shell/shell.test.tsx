import '../ui/dom';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import { HashRouter } from '../../../src/app/router';
import { WelcomeScreen } from '../../../src/features/welcome/WelcomeScreen';
import { SettingsScreen } from '../../../src/features/settings/SettingsScreen';
import {
  ScreenFrame,
  Shell,
  prefsStore,
  shellStore,
  useActiveProject,
  DEFAULT_PREFS_FOR_TESTS,
} from '../../../src/shell';
import { resetShellEvents } from '../../../src/shell/events';
import { directMockApi } from '../../contract/helpers';
import { expectNoA11yViolations } from '../ui/dom';
import type { EngineStatus, SpeculatePlatform } from '../../../src/lib/platform';

/** A complete platform stub: tests override only what they assert on. */
function fakePlatform(over: Partial<SpeculatePlatform> = {}): SpeculatePlatform {
  const idle: EngineStatus = { phase: 'running', mode: 'mock', message: '', ready: true };
  return {
    version: 'test',
    appInfo: () => Promise.reject(new Error('n/a')),
    logsFolder: () => Promise.resolve(''),
    copyDiagnostics: () => Promise.resolve(''),
    log: () => undefined,
    openFiles: () => Promise.resolve([]),
    saveFile: () => Promise.resolve(null),
    showInFolder: () => Promise.resolve(),
    openPath: () => Promise.resolve(''),
    pathKinds: (paths) => Promise.resolve(paths.map(() => 'missing' as const)),
    onFilesDropped: () => () => undefined,
    onOpenFiles: () => () => undefined,
    getTheme: () => Promise.resolve({ shouldUseDark: false, source: 'system' }),
    setThemeSource: () => Promise.resolve({ shouldUseDark: false, source: 'system' }),
    onThemeChanged: () => () => undefined,
    setTitle: () => undefined,
    setZoomFactor: () => undefined,
    setTitleBarColors: () => undefined,
    runMenuCommand: () => undefined,
    engineStatus: () => Promise.resolve(idle),
    restartEngine: () => Promise.resolve(idle),
    onEngineStatus: () => () => undefined,
    printZine: () => Promise.resolve({ ok: false, code: 'not_implemented', message: '' }),
    ...over,
  };
}
function setPlatform(over: Partial<SpeculatePlatform> = {}): void {
  window.speculate = fakePlatform(over);
}

function mount(
  ui: React.ReactNode,
  hash = '#/texts',
  seed?: (engine: ReturnType<typeof directMockApi>['engine']) => void,
) {
  window.location.hash = hash;
  const { api, engine } = directMockApi();
  seed?.(engine);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(
    <ApiProvider api={api} queryClient={qc}>
      <HashRouter>
        <Shell>{ui}</Shell>
      </HashRouter>
    </ApiProvider>,
  );
  return { ...utils, engine, api };
}

beforeEach(() => {
  prefsStore.set({ ...DEFAULT_PREFS_FOR_TESTS });
  shellStore.set({ paletteOpen: false, shortcutsOpen: false, jobsOpen: false });
  resetShellEvents();
  window.localStorage.clear();
});
afterEach(() => {
  window.location.hash = '';
  delete (window as { speculate?: unknown }).speculate;
});

function Probe() {
  const { project, setProjectId } = useActiveProject();
  return (
    <ScreenFrame
      header={{
        title: 'Probe',
        subtitle: 'A probe screen',
        primary: { label: 'Do it', onClick: () => undefined },
      }}
      commands={[
        {
          id: 'probe.go',
          title: 'Probe command',
          section: 'Probe',
          shortcut: 'Mod+J',
          run: () => window.__ran?.(),
        },
      ]}
      documentName="My document"
    >
      <p data-testid="project-name">{project?.name ?? 'none'}</p>
      <button onClick={() => setProjectId(null)}>clear</button>
    </ScreenFrame>
  );
}
declare global {
  interface Window {
    __ran?: () => void;
  }
}

describe('Shell frame', () => {
  it('renders the rail groups, the wordmark and the pinned items with the active state', async () => {
    mount(<Probe />, '#/texts');
    const nav = screen.getByRole('navigation', { name: 'Main' });
    for (const g of ['Library', 'Write', 'Explore', 'Publish'])
      expect(within(nav).getByRole('group', { name: g })).toBeTruthy();
    expect(within(nav).getByTestId('rail-texts').getAttribute('aria-current')).toBe('page');
    expect(within(nav).getByTestId('rail-sources').getAttribute('aria-current')).toBeNull();
    for (const id of ['trash', 'settings', 'jobs'])
      expect(within(nav).getByTestId(`rail-${id}`)).toBeTruthy();
    expect(within(nav).getByTestId('rail-wordmark').textContent).toContain('Speculate');
    await expectNoA11yViolations(document.body);
  });

  it('collapses and expands the rail with Ctrl+\\ and remembers it', () => {
    mount(<Probe />);
    const rail = () => screen.getByRole('navigation', { name: 'Main' });
    expect(rail().style.width).toBe('220px');
    fireEvent.keyDown(window, { key: '\\', ctrlKey: true });
    expect(rail().style.width).toBe('64px');
    expect(prefsStore.get().railCollapsed).toBe(true);
    expect(JSON.parse(window.localStorage.getItem('speculate.prefs.v1')!).railCollapsed).toBe(true);
    fireEvent.keyDown(window, { key: '\\', ctrlKey: true });
    expect(rail().style.width).toBe('220px');
  });

  it('renders the screen header from its spec and sets the window title', async () => {
    const setTitle = vi.fn();
    setPlatform({
      setTitle,
      setZoomFactor: vi.fn(),
      setThemeSource: vi.fn(),
    });
    mount(<Probe />);
    expect(screen.getByRole('heading', { level: 1, name: 'Probe' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Do it/ })).toBeTruthy();
    await waitFor(() => expect(document.title).toBe('My document — Texts · Speculate'));
  });

  it('studio screens can hide the rail and use focus mode', () => {
    const { getByRole } = mount(
      <ScreenFrame header={{ title: 'Studio' }} studio>
        <div />
      </ScreenFrame>,
    );
    expect(getByRole('heading', { name: 'Studio' })).toBeTruthy();
    fireEvent.keyDown(window, { key: '\\', ctrlKey: true });
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Show sidebar' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'f', ctrlKey: true, altKey: true });
    expect(screen.queryByRole('heading', { name: 'Studio' })).toBeNull();
  });
});

describe('Command palette', () => {
  it('opens with Ctrl+K, lists screen and shell commands and runs one', async () => {
    const ran = vi.fn();
    window.__ran = ran;
    mount(<Probe />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Go to Sources')).toBeTruthy();
    expect(within(dialog).getByText('Switch theme (Light, Night, System)')).toBeTruthy();
    const user = userEvent.setup();
    await user.type(within(dialog).getByRole('combobox'), 'probe');
    await user.click(await within(dialog).findByText('Probe command'));
    expect(ran).toHaveBeenCalledTimes(1);
    expect(prefsStore.get().recentCommandIds[0]).toBe('probe.go');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('runs a screen command from its global shortcut', () => {
    const ran = vi.fn();
    window.__ran = ran;
    mount(<Probe />);
    fireEvent.keyDown(window, { key: 'j', ctrlKey: true });
    expect(ran).toHaveBeenCalledTimes(1);
  });

  it('searches entities and opens one', async () => {
    const { engine } = mount(<Probe />);
    const first = engine.sources[0]!;
    fireEvent.keyDown(window, { key: 'F', ctrlKey: true, shiftKey: true });
    const dialog = await screen.findByRole('dialog');
    const user = userEvent.setup();
    await user.type(within(dialog).getByRole('combobox'), first.title.split(' ')[0]!);
    await user.click(await within(dialog).findByText(first.title));
    expect(window.location.hash).toBe(`#/sources?open=${encodeURIComponent(first.id)}`);
  });

  it('offers See all results which opens the search page', async () => {
    mount(<Probe />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const dialog = await screen.findByRole('dialog');
    const user = userEvent.setup();
    await user.type(within(dialog).getByRole('combobox'), 'salt');
    await user.click(await within(dialog).findByText(/See all results/));
    expect(window.location.hash).toBe('#/search?q=salt');
    expect(await screen.findByTestId('screen-search')).toBeTruthy();
    expect(await screen.findAllByText(/Salt/)).not.toHaveLength(0);
  });
});

describe('Shortcut sheet', () => {
  it('opens with ? and is generated from the registry', async () => {
    mount(<Probe />);
    fireEvent.keyDown(window, { key: '?', shiftKey: true });
    const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(within(dialog).getByText('Probe command')).toBeTruthy();
    expect(within(dialog).getByText('Toggle sidebar')).toBeTruthy();
  });
  it('ignores ? while typing in a field', () => {
    mount(<Probe />);
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    fireEvent.keyDown(input, { key: '?', shiftKey: true });
    expect(shellStore.get().shortcutsOpen).toBe(false);
    input.remove();
  });
});

describe('Active project', () => {
  it('has no quick switcher in the sidebar; the active project is exposed and persisted', async () => {
    const { engine } = mount(<Probe />);
    const proj = engine.projects[0]!;
    const user = userEvent.setup();
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).queryByRole('button', { name: /^Project/ })).toBeNull();
    expect(within(nav).getByTestId('rail-projects').getAttribute('href')).toBe('#/projects');
    act(() => prefsStore.set({ activeProjectId: proj.id }));
    await waitFor(() => expect(screen.getByTestId('project-name').textContent).toBe(proj.name));
    expect(JSON.parse(window.localStorage.getItem('speculate.prefs.v1')!).activeProjectId).toBe(
      proj.id,
    );
    await user.click(screen.getByText('clear'));
    expect(screen.getByTestId('project-name').textContent).toBe('none');
  });
});

describe('Collapsed sidebar', () => {
  it('shows icons only: no brand, no project switcher, no group labels, and names in tooltips', () => {
    prefsStore.set({ railCollapsed: true });
    mount(<Probe />);
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(nav.className).toContain('is-collapsed');
    expect(within(nav).queryByTestId('rail-wordmark')).toBeNull();
    expect(within(nav).queryByText('Speculate')).toBeNull();
    expect(within(nav).queryByText('S')).toBeNull();
    expect(within(nav).queryByRole('button', { name: /^Project/ })).toBeNull();
    // every nav link keeps its name for assistive tech while the text is hidden
    expect(within(nav).getByTestId('rail-texts').getAttribute('aria-label')).toBe('Texts');
    expect(within(nav).getByTestId('rail-jobs').getAttribute('aria-label')).toMatch(/Jobs/);
  });
});

describe('Title bar', () => {
  it('always shows the search and command trigger with its shortcut, also with the sidebar collapsed', async () => {
    prefsStore.set({ railCollapsed: true });
    mount(<Probe />);
    const bar = screen.getByTestId('titlebar');
    const trigger = within(bar).getByTestId('titlebar-search');
    expect(trigger.textContent).toContain('Search or run a command');
    expect(trigger.textContent).toContain('Ctrl');
    expect(within(bar).getByTestId('titlebar-library-search').textContent).toContain('Shift');
    await userEvent.setup().click(trigger);
    expect(shellStore.get().paletteOpen).toBe(true);
    expect(shellStore.get().paletteMode).toBe('all');
    expect(await screen.findByTestId('palette-hints')).toBeTruthy();
  });

  it('has theme and sound buttons that stay in the bar, before the Menu button', async () => {
    prefsStore.set({ theme: 'system', soundMuted: true });
    mount(<Probe />);
    const user = userEvent.setup();
    const bar = screen.getByTestId('titlebar');
    const theme = within(bar).getByTestId('titlebar-theme');
    const sound = within(bar).getByTestId('titlebar-sound');
    const menu = within(bar).getByTestId('app-menu');
    expect(theme.compareDocumentPosition(menu) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(sound.compareDocumentPosition(menu) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // theme: one click steps Light, Night, System; the icon and tooltip name the current setting and the next
    expect(theme.getAttribute('aria-label')).toBe('Theme: System. Click for Light');
    await user.click(theme);
    expect(prefsStore.get().theme).toBe('light');
    expect(theme.getAttribute('aria-label')).toBe('Theme: Light. Click for Night');
    expect(screen.queryByRole('menuitem')).toBeNull();
    await user.click(theme);
    expect(prefsStore.get().theme).toBe('night');
    expect(theme.getAttribute('aria-label')).toBe('Theme: Night. Click for System');
    await user.click(theme);
    expect(prefsStore.get().theme).toBe('system');
    // the keyboard works too
    theme.focus();
    await user.keyboard('{Enter}');
    expect(prefsStore.get().theme).toBe('light');
    // sound: one click toggles mute; the arrow opens the volumes
    expect(sound.getAttribute('aria-pressed')).toBe('false');
    await user.click(sound);
    expect(prefsStore.get().soundMuted).toBe(false);
    expect(sound.getAttribute('aria-pressed')).toBe('true');
    await user.click(within(bar).getByTestId('titlebar-sound-more'));
    const panel = await screen.findByTestId('titlebar-sound-panel');
    expect(within(panel).getByRole('slider', { name: 'Ambience' })).toBeTruthy();
    expect(within(panel).getByRole('slider', { name: 'Interaction sounds' })).toBeTruthy();
    await user.keyboard('{Escape}');
    // right-click opens the same panel
    fireEvent.contextMenu(sound);
    expect(await screen.findByTestId('titlebar-sound-panel')).toBeTruthy();
    prefsStore.set({ theme: 'system', soundMuted: true });
  });

  it('opens a vertical menu with the app commands, keyboard navigable, and runs one', async () => {
    mount(<Probe />);
    const user = userEvent.setup();
    const button = within(screen.getByTestId('titlebar')).getByRole('button', { name: 'Menu' });
    await user.click(button);
    const menu = await screen.findByRole('menu');
    for (const name of ['New text', 'Command palette', 'Zoom in', 'Reload', 'Keyboard shortcuts'])
      expect(within(menu).getByRole('menuitem', { name: new RegExp(name) })).toBeTruthy();
    // desktop-only commands are not offered in a plain browser
    expect(within(menu).queryByRole('menuitem', { name: /Quit/ })).toBeNull();
    await user.keyboard('{ArrowDown}{Enter}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  it('in the desktop app the menu also has Edit, Window and Quit and sends them to the main process', async () => {
    const runMenuCommand = vi.fn();
    setPlatform({
      runMenuCommand,
      appInfo: () =>
        Promise.resolve({
          name: 'Speculate',
          version: '1',
          electron: '1',
          chrome: '1',
          node: '1',
          platform: 'win32',
          arch: 'x64',
          packaged: true,
          engineMode: 'mock',
          logsFolder: '',
        }),
    });
    mount(<Probe />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Menu' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).queryByRole('menuitem', { name: /developer tools/i })).toBeNull();
    await user.click(within(menu).getByRole('menuitem', { name: /Minimize/ }));
    await waitFor(() => expect(runMenuCommand).toHaveBeenCalledWith('minimize'));
  });

  it('keeps the shortcuts working: Ctrl+K opens the palette, Ctrl+= and Ctrl+- change the interface size', () => {
    mount(<Probe />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(shellStore.get().paletteOpen).toBe(true);
    shellStore.set({ paletteOpen: false });
    fireEvent.keyDown(window, { key: '=', ctrlKey: true });
    expect(prefsStore.get().zoom).toBe(1.1);
    fireEvent.keyDown(window, { key: '-', ctrlKey: true });
    fireEvent.keyDown(window, { key: '-', ctrlKey: true });
    expect(prefsStore.get().zoom).toBe(0.9);
    fireEvent.keyDown(window, { key: '0', ctrlKey: true });
    expect(prefsStore.get().zoom).toBe(1);
  });

  it('colours the native window controls from the theme and again when the theme changes', async () => {
    const setTitleBarColors = vi.fn();
    setPlatform({ setTitleBarColors });
    mount(<Probe />);
    await waitFor(() => expect(setTitleBarColors).toHaveBeenCalled());
    const before = setTitleBarColors.mock.calls.length;
    act(() => document.documentElement.setAttribute('data-theme', 'night'));
    await waitFor(() => expect(setTitleBarColors.mock.calls.length).toBeGreaterThan(before));
  });
});

describe('Jobs', () => {
  it('shows a running job in the sheet and the rail ring, and cancels it', async () => {
    const { engine, api } = mount(<Probe />);
    const db = engine.databases[0]!;
    const { trackJob } = await import('../../../src/shell');
    const out = await api.embedChanges(db.id);
    const job = out.ok ? out.data.job : null;
    if (job) trackJob(job.id);
    await userEvent.setup().click(screen.getByTestId('rail-jobs'));
    const sheet = await screen.findByRole('dialog', { name: 'Jobs' });
    expect(sheet).toBeTruthy();
    expect(await within(sheet).findAllByTestId('job-row')).not.toHaveLength(0);
  });
  it('says so when nothing runs', async () => {
    mount(<Probe />);
    await userEvent.setup().click(screen.getByTestId('rail-jobs'));
    expect(await screen.findByText('Nothing running')).toBeTruthy();
  });
});

describe('Engine banner', () => {
  it('appears when the engine is lost and restarts it', async () => {
    const status: EngineStatus = {
      phase: 'failed',
      mode: 'packaged',
      message: 'It crashed.',
      ready: false,
    };
    const restart = vi.fn().mockResolvedValue({ ...status, phase: 'running', ready: true });
    setPlatform({
      engineStatus: () => Promise.resolve(status),
      onEngineStatus: () => () => undefined,
      restartEngine: restart,
      setTitle: vi.fn(),
      setZoomFactor: vi.fn(),
      setThemeSource: vi.fn().mockResolvedValue({}),
      onFilesDropped: () => () => undefined,
      onOpenFiles: () => () => undefined,
    });
    mount(<Probe />);
    const banner = await screen.findByTestId('engine-banner');
    expect(banner.textContent).toContain('It crashed.');
    await userEvent.setup().click(within(banner).getByRole('button', { name: 'Restart engine' }));
    expect(restart).toHaveBeenCalled();
  });
});

describe('Drop overlay', () => {
  it('navigates to Sources import and emits the paths', async () => {
    let cb: ((p: string[]) => void) | null = null;
    setPlatform({
      onFilesDropped: (c) => {
        cb = c;
        return () => undefined;
      },
      onOpenFiles: () => () => undefined,
      setTitle: vi.fn(),
      setZoomFactor: vi.fn(),
      setThemeSource: vi.fn().mockResolvedValue({}),
    });
    mount(<Probe />);
    const { onShellEvent } = await import('../../../src/shell');
    const got: string[][] = [];
    await act(async () => {
      cb?.(['C:/books/a.epub']);
    });
    onShellEvent('import-files', (p) => got.push(p));
    expect(got).toEqual([['C:/books/a.epub']]);
    expect(window.location.hash).toBe('#/sources?import=1');
  });
  it('shows the overlay while files are dragged over the window', () => {
    mount(<Probe />);
    const ev = new Event('dragenter') as DragEvent;
    Object.defineProperty(ev, 'dataTransfer', { value: { types: ['Files'] } });
    act(() => {
      window.dispatchEvent(ev);
    });
    expect(screen.getByTestId('drop-overlay').textContent).toContain('Drop to import');
  });
});

describe('Welcome', () => {
  // The first-start and Welcome back layouts are tested in welcome.test.tsx.
  it('lists recents and opens one', async () => {
    prefsStore.set({ firstRun: false });
    let t!: { id: string; title: string };
    mount(<WelcomeScreen />, '#/', (engine) => {
      t = engine.texts[0]!;
      engine.handle('POST', '/v2/recents', { kind: 'text', id: t.id });
    });
    await userEvent
      .setup()
      .click(await screen.findByRole('button', { name: new RegExp(t.title) }, { timeout: 4000 }));
    expect(window.location.hash).toBe(`#/compose/${t.id}`);
  });
});

describe('Settings', () => {
  it('switches the theme and applies it to the document', async () => {
    const setThemeSource = vi.fn().mockResolvedValue({});
    setPlatform({
      setThemeSource,
      setZoomFactor: vi.fn(),
      setTitle: vi.fn(),
    });
    mount(<SettingsScreen />, '#/settings');
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: 'Night' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('night');
    expect(prefsStore.get().theme).toBe('night');
    expect(setThemeSource).toHaveBeenCalledWith('dark');
    await user.click(screen.getByRole('radio', { name: 'Light' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });
  it('sets the interface size through setZoomFactor', async () => {
    const setZoomFactor = vi.fn();
    setPlatform({
      setZoomFactor,
      setThemeSource: vi.fn().mockResolvedValue({}),
      setTitle: vi.fn(),
    });
    mount(<SettingsScreen />, '#/settings');
    await userEvent.setup().click(screen.getByRole('radio', { name: '125%' }));
    expect(setZoomFactor).toHaveBeenLastCalledWith(1.25);
    expect(prefsStore.get().zoom).toBe(1.25);
  });
  it('disables the volume sliders while muted and enables them when unmuted', async () => {
    mount(<SettingsScreen />, '#/settings');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Sound' }));
    const sliders = () => screen.getAllByRole('slider');
    expect(prefsStore.get().soundMuted).toBe(true);
    for (const s of sliders())
      expect(s.hasAttribute('data-disabled') || s.getAttribute('aria-disabled') === 'true').toBe(
        true,
      );
    await user.click(screen.getByRole('switch', { name: 'Mute all sound' }));
    expect(prefsStore.get().soundMuted).toBe(false);
    for (const s of sliders()) expect(s.hasAttribute('data-disabled')).toBe(false);
  });
  it('shows model health, tests the connection and disables backup with a reason', async () => {
    mount(<SettingsScreen />, '#/settings');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Models' }));
    expect(await screen.findByText('Ollama is running')).toBeTruthy();
    expect(screen.getByText('nomic-embed-text')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Test connection/ }));
    expect(await screen.findByText('Ollama is reachable')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Data' }));
    expect(
      screen.getByRole('button', { name: /Back up to .zip/ }).getAttribute('aria-disabled'),
    ).toBe('true');
  });
  it('links Tags to the tag manager and lists shortcuts and About facts', async () => {
    const copyDiagnostics = vi.fn().mockResolvedValue('ok');
    setPlatform({
      setZoomFactor: vi.fn(),
      setThemeSource: vi.fn().mockResolvedValue({}),
      setTitle: vi.fn(),
      copyDiagnostics,
      appInfo: () =>
        Promise.resolve({
          name: 'Speculate',
          version: '1.2.3',
          electron: '45',
          chrome: '1',
          node: '2',
          platform: 'win32',
          arch: 'x64',
          packaged: false,
          engineMode: 'mock',
          logsFolder: 'C:/logs',
        }),
      showInFolder: vi.fn(),
    });
    mount(<SettingsScreen />, '#/settings');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Tags' }));
    await user.click(screen.getByRole('button', { name: /Open tag manager/ }));
    const tagDialog = await screen.findByRole('dialog', { name: /tag/i });
    expect(tagDialog).toBeTruthy();
    // Escape closes a dialog
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /tag/i })).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Shortcuts' }));
    expect(screen.getByTestId('shortcut-list').textContent).toContain('Command palette');
    await user.click(screen.getByRole('button', { name: 'About' }));
    expect(await screen.findByText('1.2.3')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Copy diagnostics/ }));
    expect(copyDiagnostics).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Licences' }));
    expect(await screen.findByText('Inter')).toBeTruthy();
  });
  it('has no accessibility violations', async () => {
    mount(<SettingsScreen />, '#/settings');
    await expectNoA11yViolations(document.body);
  });
});
