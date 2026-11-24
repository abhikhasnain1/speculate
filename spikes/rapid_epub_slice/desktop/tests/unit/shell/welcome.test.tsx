import '../ui/dom';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import { HashRouter } from '../../../src/app/router';
import { WelcomeScreen } from '../../../src/features/welcome/WelcomeScreen';
import { Shell, prefsStore, shellStore, DEFAULT_PREFS_FOR_TESTS } from '../../../src/shell';
import { resetShellEvents } from '../../../src/shell/events';
import { MOCK_ARCHIVE_PATH } from '../../../src/mock/ext/archive';
import { directMockApi } from '../../contract/helpers';
import { expectNoA11yViolations } from '../ui/dom';

type Engine = ReturnType<typeof directMockApi>['engine'];

function mount(seed?: (engine: Engine) => void) {
  window.location.hash = '#/';
  const { api, engine } = directMockApi();
  seed?.(engine);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <ApiProvider api={api} queryClient={qc}>
      <HashRouter>
        <Shell>
          <WelcomeScreen />
        </Shell>
      </HashRouter>
    </ApiProvider>,
  );
  return { api, engine };
}

/** The shared Button marks a blocked (disabled or busy) button with aria-disabled. */
const blocked = (b: HTMLElement) => b.getAttribute('aria-disabled') === 'true';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  prefsStore.set({ ...DEFAULT_PREFS_FOR_TESTS });
  shellStore.set({ paletteOpen: false, shortcutsOpen: false, jobsOpen: false });
  resetShellEvents();
  window.localStorage.clear();
  delete (window as { __samplePath?: unknown }).__samplePath;
});
afterEach(() => {
  window.location.hash = '';
  delete (window as { __samplePath?: unknown }).__samplePath;
  delete (window as { speculate?: unknown }).speculate;
});

describe('Welcome, first start', () => {
  it('shows the title, the line and two equal cards, and no three-step row', async () => {
    (window as { __samplePath?: string }).__samplePath = MOCK_ARCHIVE_PATH;
    mount();
    expect(screen.getByRole('heading', { level: 1, name: 'Speculate' })).toBeTruthy();
    expect(
      screen.getByText('Read across your library. Make poems and zines from it.'),
    ).toBeTruthy();
    const sample = screen.getByTestId('welcome-sample');
    expect(within(sample).getByRole('heading', { name: /What.s in a Sci-Fi Poem/ })).toBeTruthy();
    expect(within(sample).getByText('21 books · 36 poems')).toBeTruthy();
    expect(within(sample).getByText('a map, poems, a zine')).toBeTruthy();
    const own = screen
      .getByRole('heading', { name: 'Start with your own texts' })
      .closest('article')!;
    expect(within(own).getByText(/EPUB, PDF, DOCX, TXT and MD/)).toBeTruthy();
    for (const old of ['Collect', 'Explore', 'Compose and publish'])
      expect(screen.queryByRole('heading', { name: old })).toBeNull();
    await waitFor(() =>
      expect(blocked(screen.getByRole('button', { name: 'Open the sample' }))).toBe(false),
    );
    await expectNoA11yViolations(document.body);
  });

  it('Import goes to the import sheet; How it works opens the Wiki; the intro can be skipped', async () => {
    mount();
    const user = userEvent.setup();
    await user.click(
      within(screen.getByTestId('welcome-first-run')).getByRole('button', { name: 'Import' }),
    );
    expect(window.location.hash).toBe('#/sources?import=1');
    window.location.hash = '#/';
    await user.click(await screen.findByRole('button', { name: 'How it works' }));
    expect(window.location.hash).toBe('#/wiki/getting-started');
    window.location.hash = '#/';
    await user.click(await screen.findByTestId('welcome-dismiss'));
    expect(prefsStore.get().firstRun).toBe(false);
  });

  it('says calmly that the sample is not in this build and disables the button', async () => {
    mount();
    expect((await screen.findByTestId('welcome-sample-missing')).textContent).toMatch(
      /not part of this build/,
    );
    expect(blocked(screen.getByRole('button', { name: 'Open the sample' }))).toBe(true);
  });

  it('asks the desktop app for the sample path', async () => {
    const calls: string[] = [];
    const idle = { phase: 'running', mode: 'mock', message: '', ready: true };
    window.speculate = {
      version: 'test',
      appInfo: () => Promise.reject(new Error('n/a')),
      log: () => undefined,
      onFilesDropped: () => () => undefined,
      onOpenFiles: () => () => undefined,
      getTheme: () => Promise.resolve({ shouldUseDark: false, source: 'system' }),
      onThemeChanged: () => () => undefined,
      setTitle: () => undefined,
      setThemeSource: () => Promise.resolve({ shouldUseDark: false, source: 'system' }),
      setZoomFactor: () => undefined,
      setTitleBarColors: () => undefined,
      runMenuCommand: () => undefined,
      engineStatus: () => Promise.resolve(idle),
      onEngineStatus: () => () => undefined,
      samplePath: () => {
        calls.push('asked');
        return Promise.resolve(MOCK_ARCHIVE_PATH);
      },
    } as unknown as typeof window.speculate;
    mount();
    await waitFor(() =>
      expect(blocked(screen.getByRole('button', { name: 'Open the sample' }))).toBe(false),
    );
    expect(calls).toEqual(['asked']);
  });

  it('Open the sample waits while the engine is starting, then can be clicked', async () => {
    const listeners: ((s: unknown) => void)[] = [];
    const push = (s: unknown) => listeners.forEach((l) => l(s));
    const starting = { phase: 'initializing', mode: 'packaged', message: '', ready: false };
    window.speculate = {
      version: 'test',
      appInfo: () => Promise.reject(new Error('n/a')),
      log: () => undefined,
      onFilesDropped: () => () => undefined,
      onOpenFiles: () => () => undefined,
      getTheme: () => Promise.resolve({ shouldUseDark: false, source: 'system' }),
      onThemeChanged: () => () => undefined,
      setTitle: () => undefined,
      setThemeSource: () => Promise.resolve({ shouldUseDark: false, source: 'system' }),
      setZoomFactor: () => undefined,
      setTitleBarColors: () => undefined,
      runMenuCommand: () => undefined,
      engineStatus: () => Promise.resolve(starting),
      onEngineStatus: (cb: (s: unknown) => void) => {
        listeners.push(cb);
        return () => undefined;
      },
      samplePath: () => Promise.resolve(MOCK_ARCHIVE_PATH),
    } as unknown as typeof window.speculate;
    mount();
    const waiting = await screen.findByRole('button', { name: /Getting ready/ });
    expect(blocked(waiting)).toBe(true);
    act(() => push({ phase: 'running', mode: 'packaged', message: '', ready: true }));
    await waitFor(() =>
      expect(blocked(screen.getByRole('button', { name: 'Open the sample' }))).toBe(false),
    );
  });

  it('Open the sample imports the archive, makes the project active and opens its map', async () => {
    (window as { __samplePath?: string }).__samplePath = MOCK_ARCHIVE_PATH;
    const { engine } = mount();
    const before = engine.projects.length;
    const user = userEvent.setup();
    const button = await screen.findByRole('button', { name: 'Open the sample' });
    await waitFor(() => expect(blocked(button)).toBe(false));
    await user.click(button);
    // The existing import runs with its progress in a dialog; nothing waits for a second click.
    expect(await screen.findByRole('dialog', { name: 'Open the sample' })).toBeTruthy();
    await waitFor(() => expect(window.location.hash).toMatch(/^#\/(observe\/|projects\?focus=)/), {
      timeout: 6000,
    });
    expect(engine.projects.length).toBe(before + 1);
    const imported = engine.projects.find(
      (p) => p.name.startsWith('Weather Studies') && p.id === prefsStore.get().activeProjectId,
    );
    expect(imported).toBeTruthy();
    expect(prefsStore.get().firstRun).toBe(false);
  });

  it('opens the project it already has instead of importing it again', async () => {
    (window as { __samplePath?: string }).__samplePath =
      'C:/app/resources/sample/whats-in-a-sci-fi-poem.speculate';
    let exportJob = '';
    const { engine } = mount((e) => {
      const p = e.projects[0]!;
      const res = e.handle('POST', '/v2/project-archives/export', {
        project_id: p.id,
        path: 'C:/app/resources/sample/whats-in-a-sci-fi-poem.speculate',
        include_book_files: true,
      });
      exportJob = (res.body as { job: { id: string } }).job.id;
    });
    await sleep(400); // the mock export job finishes and writes the archive
    engine.handle('GET', `/v2/jobs/${exportJob}`, null); // finishing the job writes the archive
    const before = engine.projects.length;
    const existing = engine.projects[0]!;
    const user = userEvent.setup();
    const button = await screen.findByRole('button', { name: 'Open the sample' });
    await waitFor(() => expect(blocked(button)).toBe(false));
    await user.click(button);
    await waitFor(() => expect(prefsStore.get().activeProjectId).toBe(existing.id), {
      timeout: 6000,
    });
    expect(screen.queryByRole('dialog', { name: 'Open the sample' })).toBeNull();
    expect(engine.projects.length).toBe(before);
    expect(window.location.hash).toMatch(/^#\/(observe\/|projects\?focus=)/);
  });
});

describe('Welcome back', () => {
  it('shows only the recent items: no Projects list and no What is new', async () => {
    prefsStore.set({ firstRun: false });
    mount();
    expect(screen.getByTestId('welcome-returning')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Continue' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Projects' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'All projects' })).toBeNull();
    expect(screen.queryByText(/what.s new/i)).toBeNull();
    expect(screen.queryByTestId('welcome-sample')).toBeNull();
    await expectNoA11yViolations(document.body);
  });
});
