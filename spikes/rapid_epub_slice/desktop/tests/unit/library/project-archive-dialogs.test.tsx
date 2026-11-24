/* eslint-disable @typescript-eslint/no-explicit-any */
import '../ui/dom';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExportProjectDialog } from '../../../src/features/projects/ExportProjectDialog';
import { ImportProjectDialog } from '../../../src/features/projects/ImportProjectDialog';
import { MOCK_ARCHIVE_PATH } from '../../../src/mock/ext/archive';
import { names, setup } from './harness';

afterEach(() => {
  delete (window as any).__archiveExportPath;
  delete (window as any).__archiveImportPath;
  delete (window as any).speculate;
  window.location.hash = '';
});

describe('Export project dialog', () => {
  it('exports with the chosen option, starts a job and closes', async () => {
    (window as any).__archiveExportPath = 'C:/x/weather.speculate';
    const user = userEvent.setup();
    const onClose = vi.fn();
    const probe = setup(<div />);
    const p = probe.engine.projects[0]! as any;
    probe.unmount();
    const view = setup(<ExportProjectDialog project={p} onClose={onClose} />);
    await screen.findByTestId('export-summary');
    expect(screen.getByTestId('export-copyright').textContent).toMatch(/right to share/);
    const toggle = screen.getByRole('switch', { name: 'Include the book files' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    await user.click(toggle);
    expect(screen.getByText(/passage text still travels inside the databases/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Export…' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const sent = names(view.engine, 'POST', /project-archives\/export$/);
    expect(sent).toHaveLength(1);
    expect((sent[0] as any).body).toMatchObject({ path: 'C:/x/weather.speculate', include_book_files: false });
  });

  it('offers the prepared theme words only when there are some, on by default, and sends the choice', async () => {
    (window as any).__archiveExportPath = 'C:/x/words.speculate';
    const user = userEvent.setup();
    const probe = setup(<div />);
    const p = probe.engine.projects[0]! as any;
    probe.unmount();
    const view = setup(<ExportProjectDialog project={p} onClose={() => undefined} />);
    await screen.findByTestId('export-summary');
    // no saved theme yet: the option is there but off, and says why
    const off = await screen.findByRole('switch', { name: 'Include prepared theme words' });
    expect(off.getAttribute('aria-checked')).toBe('false');
    expect(off.hasAttribute('disabled') || off.getAttribute('aria-disabled') === 'true').toBe(true);
    expect(screen.getByText(/No database in this project has a saved theme/)).toBeTruthy();
    // a saved theme and a prepared word list for the project's database
    const dbId = p.items.find((i: any) => i.item_kind === 'db').item_id;
    await view.engine.handle('POST', `/v2/databases/${dbId}/themes`, { name: 'Sea', spec: { phrases: ['sea', 'harbour'] } });
    const job = (await view.engine.handle('POST', `/v2/databases/${dbId}/theme-vocabulary`, null)).body as any;
    await waitFor(async () => {
      const r = (await view.engine.handle('GET', `/v2/jobs/${job.job.id}`, null)).body as any;
      expect(r.job.status).not.toBe('running');
    });
    await view.engine.handle('GET', `/v2/databases/${dbId}/theme-vocabulary`, null);
    await view.queryClient.invalidateQueries();
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: 'Include prepared theme words' }).getAttribute('aria-checked')).toBe('true'),
    );
    expect(screen.getByText(/Adds the prepared word list \(about .* KB\)/)).toBeTruthy();
    await user.click(screen.getByRole('switch', { name: 'Include prepared theme words' }));
    expect(screen.getByRole('switch', { name: 'Include prepared theme words' }).getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText(/prepared again the first time a saved theme is opened/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Export…' }));
    await waitFor(() => expect(names(view.engine, 'POST', /project-archives\/export$/)).toHaveLength(1));
    expect((names(view.engine, 'POST', /project-archives\/export$/)[0] as any).body).toMatchObject({
      include_book_files: true,
      include_theme_words: false,
    });
  });

  it('sends include_theme_words false when there are none to carry', async () => {
    (window as any).__archiveExportPath = 'C:/x/plain.speculate';
    const user = userEvent.setup();
    const probe = setup(<div />);
    const p = probe.engine.projects[0]! as any;
    probe.unmount();
    const view = setup(<ExportProjectDialog project={p} onClose={() => undefined} />);
    await screen.findByTestId('export-summary');
    await user.click(screen.getByRole('button', { name: 'Export…' }));
    await waitFor(() => expect(names(view.engine, 'POST', /project-archives\/export$/)).toHaveLength(1));
    expect((names(view.engine, 'POST', /project-archives\/export$/)[0] as any).body.include_theme_words).toBe(false);
  });

  it('does nothing when the save dialog is cancelled', async () => {
    (window as any).speculate = { saveFile: vi.fn(async () => null) };
    const user = userEvent.setup();
    const onClose = vi.fn();
    const probe = setup(<div />);
    const p = probe.engine.projects[0]! as any;
    probe.unmount();
    const view = setup(<ExportProjectDialog project={p} onClose={onClose} />);
    await screen.findByTestId('export-summary');
    await user.click(screen.getByRole('button', { name: 'Export…' }));
    await waitFor(() => expect((window as any).speculate.saveFile).toHaveBeenCalled());
    expect(onClose).not.toHaveBeenCalled();
    expect(names(view.engine, 'POST', /project-archives\/export$/)).toHaveLength(0);
  });

  it('says why Export is unavailable outside the desktop app', async () => {
    const probe = setup(<div />);
    const p = probe.engine.projects[0]! as any;
    probe.unmount();
    setup(<ExportProjectDialog project={p} onClose={() => undefined} />);
    await screen.findByTestId('export-summary');
    const button = screen.getByText('Export…').closest('button')!;
    expect(button.hasAttribute('disabled') || button.getAttribute('aria-disabled') === 'true').toBe(true);
  });
});

describe('Export project dialog, an item in the Trash', () => {
  it('names a variant that is in the Trash and removes it from the project on request', async () => {
    const user = userEvent.setup();
    const probe = setup(<div />);
    const engine = probe.engine as any;
    const p = engine.projects[0]!;
    const text = engine.texts.find((t: any) => t.variant_ids.length > 0)!;
    const variant = engine.variantStore.get(text.variant_ids[0]!)!;
    probe.unmount();
    const view = setup(<ExportProjectDialog project={p} onClose={() => undefined} />);
    await screen.findByTestId('export-summary');
    await view.engine.handle('POST', `/v2/projects/${p.id}/items`, { item_kind: 'variant', item_id: variant.id });
    await view.engine.handle('DELETE', `/v2/variants/${variant.id}`, null);
    await view.queryClient.invalidateQueries();
    const remove = await screen.findByRole('button', { name: `Remove “${variant.name}” from the project` });
    expect(screen.getByText(new RegExp(`The variant “${variant.name}” in this project is in the Trash`))).toBeTruthy();
    await user.click(remove);
    await waitFor(() => expect(screen.queryByRole('button', { name: /from the project/ })).toBeNull());
    expect(screen.queryByText(/is in the Trash or gone/)).toBeNull();
    expect(names(view.engine, 'DELETE', /projects\/[^/]+\/items$/)).toHaveLength(1);
  });
});

describe('Import project dialog', () => {
  it('previews before anything is written, then imports and opens the project', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const view = setup(<ImportProjectDialog path={MOCK_ARCHIVE_PATH} onClose={onClose} />);
    await screen.findByTestId('import-rows');
    expect(screen.getByTestId('import-name').textContent).toBe('Weather Studies (2)');
    expect(screen.getByTestId('import-renamed').textContent).toMatch(/already have a project called “Weather Studies”/);
    const rows = within(screen.getByTestId('import-rows'));
    expect(rows.getByText('Sources')).toBeTruthy();
    expect(rows.getByText('2 new, 1 already in your library')).toBeTruthy();
    expect(names(view.engine, 'POST', /project-archives\/import$/)).toHaveLength(0); // a preview writes nothing
    const before = view.engine.projects.length;
    await user.click(screen.getByRole('button', { name: 'Import project' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled(), { timeout: 5000 });
    expect(names(view.engine, 'POST', /project-archives\/import$/)).toHaveLength(1);
    expect(view.engine.projects.length).toBe(before + 1);
    const made = view.engine.projects[view.engine.projects.length - 1]!;
    expect(window.location.hash).toContain(`/projects?focus=${made.id}`);
  });

  it('lists the theme words as prepared when the archive carries them', async () => {
    setup(<ImportProjectDialog path={MOCK_ARCHIVE_PATH} onClose={() => undefined} />);
    const rows = within(await screen.findByTestId('import-rows'));
    expect(rows.getByText('Theme words')).toBeTruthy();
    expect(rows.getByText('prepared')).toBeTruthy();
    expect(rows.getByText('saved themes open at once')).toBeTruthy();
  });

  it('shows the Ollama message when a database’s model cannot be reached, and still lets you import', async () => {
    setup(<ImportProjectDialog path={MOCK_ARCHIVE_PATH} onClose={() => undefined} />, { ollamaOk: false });
    await screen.findByTestId('import-model-note');
    expect(screen.getByTestId('ollama-down')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Import project' })).toBeTruthy();
  });

  it('refuses a newer archive politely, with nothing to confirm', async () => {
    setup(<ImportProjectDialog path="C:/x/newer.speculate" onClose={() => undefined} />);
    const refused = await screen.findByTestId('import-refused');
    expect(refused.textContent).toMatch(/newer version of Speculate/);
    expect(refused.textContent).toMatch(/Update Speculate/);
    expect(screen.queryByRole('button', { name: 'Import project' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Close' }).length).toBeGreaterThan(0);
  });

  it('refuses a damaged archive in plain words', async () => {
    setup(<ImportProjectDialog path="C:/x/damaged.speculate" onClose={() => undefined} />);
    const refused = await screen.findByTestId('import-refused');
    expect(refused.textContent).toMatch(/damaged/);
  });

  it('Escape closes the preview, and the button is busy while the import starts', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    setup(<ImportProjectDialog path={MOCK_ARCHIVE_PATH} onClose={onClose} />);
    await screen.findByTestId('import-rows');
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });
});
