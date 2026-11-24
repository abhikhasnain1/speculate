import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { EmbedSheet } from '../../../src/features/embed';
import { RebuildSheet } from '../../../src/features/databases/RebuildSheet';
import { useDatabases } from '../../../src/api/queries';
import { names, setup } from '../library/harness';

let restore: () => void = () => undefined;
afterEach(() => {
  restore();
  document.body.style.pointerEvents = '';
});

async function toModelStep(user: ReturnType<typeof userEvent.setup>) {
  const ctx = setup(<EmbedSheet open onOpenChange={() => undefined} seed={{ allowPick: true }} />);
  restore = ctx.restore;
  const sheet = await screen.findByTestId('embed-sheet');
  await within(sheet).findByText('Salt Atlas');
  await user.click(within(sheet).getByRole('checkbox', { name: /Salt Atlas/ }));
  await user.click(screen.getByRole('button', { name: 'Next' }));
  await within(sheet).findByRole('textbox', { name: 'Database name' });
  return { ctx, sheet };
}

describe('build options in the embed sheet', () => {
  it('both are off until chosen, and a default embed sends no options', async () => {
    const user = userEvent.setup();
    const { ctx, sheet } = await toModelStep(user);
    const options = within(sheet).getByTestId('build-options');
    expect(
      within(options).getByRole('switch', { name: 'Hide names' }).getAttribute('aria-checked'),
    ).toBe('false');
    expect(
      within(options)
        .getByRole('switch', { name: 'Also embed for clustering' })
        .getAttribute('aria-checked'),
    ).toBe('false');
    expect(options.textContent).toMatch(/Off by default/);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(within(sheet).getByTestId('embed-step-review').textContent).toMatch(
      /Build optionsStandard/,
    );
    expect(within(sheet).queryByTestId('embed-cost')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Embed' }));
    await waitFor(() => expect(names(ctx.engine, 'POST', /\/v2\/databases$/)).toHaveLength(1));
    const db = ctx.engine.databases.find((d) => d.title === 'Salt Atlas');
    expect(db?.options).toBeUndefined();
  });

  it('chosen options show in the review with their cost, and are sent with the database', async () => {
    const user = userEvent.setup();
    const { ctx, sheet } = await toModelStep(user);
    await user.click(within(sheet).getByRole('switch', { name: 'Hide names' }));
    await user.click(within(sheet).getByRole('switch', { name: 'Also embed for clustering' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    const review = within(sheet).getByTestId('embed-step-review');
    expect(review.textContent).toMatch(/Names hidden · Clustering vectors/);
    await waitFor(() =>
      expect(within(sheet).getByTestId('embed-cost').textContent).toMatch(
        /vectors will take about/,
      ),
    );
    expect(within(sheet).getByTestId('embed-cost').textContent).toMatch(/about twice as long/);
    await user.click(screen.getByRole('button', { name: 'Embed' }));
    await waitFor(() => expect(names(ctx.engine, 'POST', /\/v2\/databases$/)).toHaveLength(1));
    expect(ctx.engine.databases.find((d) => d.title === 'Salt Atlas')?.options).toEqual({
      hide_names: true,
      clustering: true,
    });
  });

  it('a model without the clustering instruction cannot take that option', async () => {
    const user = userEvent.setup();
    const { sheet } = await toModelStep(user);
    const clustering = () =>
      within(sheet).getByRole('switch', { name: 'Also embed for clustering' });
    await user.click(clustering());
    expect(clustering().getAttribute('aria-checked')).toBe('true');
    await user.click(within(sheet).getByRole('combobox', { name: 'Embedding model' }));
    await user.click(await screen.findByRole('option', { name: /mxbai-embed-large/ }));
    expect(clustering().getAttribute('aria-checked')).toBe('false');
    expect((clustering() as HTMLButtonElement).disabled).toBe(true);
    expect(within(sheet).getByTestId('build-options').textContent).toMatch(
      /no clustering instruction/,
    );
  });
});

function RebuildHost({ model, onClose }: { model: string; onClose: () => void }) {
  const dbs = useDatabases();
  return (
    <RebuildSheet database={dbs.data?.find((d) => d.model === model) ?? null} onClose={onClose} />
  );
}

describe('rebuild with these options', () => {
  it('starts from how the database is built, asks for a change, says what it does, and rebuilds', async () => {
    const user = userEvent.setup();
    const closed: number[] = [];
    const ctx = setup(<RebuildHost model="nomic-embed-text" onClose={() => closed.push(1)} />);
    restore = ctx.restore;
    const sheet = await screen.findByTestId('rebuild-sheet');
    expect(sheet.textContent).toMatch(/Built with: Standard/);
    const confirm = screen.getByTestId('rebuild-confirm') as HTMLButtonElement;
    expect(confirm.disabled || confirm.getAttribute('aria-disabled') === 'true').toBe(true);
    const clustering = () =>
      within(sheet).getByRole('switch', { name: 'Also embed for clustering' });
    await waitFor(() => expect((clustering() as HTMLButtonElement).disabled).toBe(false));
    await user.click(clustering());
    expect(within(sheet).getByTestId('rebuild-plan').textContent).toMatch(
      /search vectors are kept/,
    );
    expect(within(sheet).getByTestId('rebuild-plan').textContent).toMatch(
      /saved groups stay exactly as they are/,
    );
    await user.click(screen.getByTestId('rebuild-confirm'));
    await waitFor(() => expect(names(ctx.engine, 'POST', /\/rebuild$/)).toHaveLength(1));
    await waitFor(() => expect(closed).toEqual([1]));
    const job = [...ctx.engine.jobs.values()].find((j) => j.rebuild);
    expect(job?.rebuild).toEqual({ hide_names: false, clustering: true });
  });

  it('a model without the instruction keeps the option off and says why', async () => {
    const ctx = setup(<RebuildHost model="mxbai-embed-large" onClose={() => undefined} />);
    restore = ctx.restore;
    const sheet = await screen.findByTestId('rebuild-sheet');
    const clustering = within(sheet).getByRole('switch', { name: 'Also embed for clustering' });
    await waitFor(() => expect((clustering as HTMLButtonElement).disabled).toBe(true));
    expect(sheet.textContent).toMatch(/no clustering instruction/);
  });

  it('shows the new options on the database once the job is done', async () => {
    const user = userEvent.setup();
    const ctx = setup(<RebuildHost model="nomic-embed-text" onClose={() => undefined} />);
    restore = ctx.restore;
    const sheet = await screen.findByTestId('rebuild-sheet');
    await waitFor(() =>
      expect(
        (within(sheet).getByRole('switch', { name: 'Hide names' }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    await user.click(within(sheet).getByRole('switch', { name: 'Hide names' }));
    await user.click(screen.getByTestId('rebuild-confirm'));
    await waitFor(() => expect(names(ctx.engine, 'POST', /\/rebuild$/)).toHaveLength(1));
    const job = [...ctx.engine.jobs.values()].find((j) => j.rebuild)!;
    await waitFor(async () => {
      await ctx.api.getJob(job.id);
      const db = ctx.engine.databases.find((d) => d.model === 'nomic-embed-text')!;
      expect(ctx.engine.dbView(db).options).toEqual({ hide_names: true, clustering: false });
    });
    const target = ctx.engine.databases.find((d) => d.model === 'nomic-embed-text')!;
    expect(ctx.engine.dbView(target).chunk_count).toBe(target.chunk_count); // the passages did not change
  });
});
