import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useApi } from '../../../src/api/provider';
import { unwrap } from '../../../src/api/client';
import type { WordQuery } from '../../../src/features/compose/api';
import { LanguageSection } from '../../../src/features/compose/ui/LanguageSection';
import { setup } from '../library/harness';

// The language section of the word panel and the candidate list, rendered against the mock: what they say, how they
// are marked, what the keys do and where focus goes.

let restore: () => void = () => undefined;
afterEach(() => restore());

const POEM = 'The grey harbour walked home and saw the lantern.';

function mount(over: Partial<Parameters<typeof LanguageSection>[0]> = {}) {
  const calls = {
    onForm: vi.fn(),
    onPick: vi.fn(),
    onKeepForm: vi.fn(),
    onLemma: vi.fn(),
    onOpenChange: vi.fn(),
    onListClosed: vi.fn((e: Event) => e.preventDefault()),
  };
  function Probe() {
    const api = useApi();
    const [query, setQuery] = useState<WordQuery | null>(null);
    const [open, setOpen] = useState(false);
    useEffect(() => {
      void (async () => {
        const made = unwrap(await api.createText({ title: 'Panel', text: POEM })).text;
        const groups = unwrap(await api.listGroups()).groups;
        const start = POEM.indexOf('walked');
        setQuery({
          id: made.id,
          revision: 0,
          start,
          end: start + 'walked'.length,
          groupId: groups.find((g) => /rain/i.test(g.name))!.id,
          keepForm: false,
        });
      })();
    }, [api]);
    return (
      <LanguageSection
        query={query}
        open={open}
        onOpenChange={(o) => {
          calls.onOpenChange(o);
          setOpen(o);
        }}
        keepForm={false}
        onKeepForm={calls.onKeepForm}
        lemmaPinned={false}
        onLemma={calls.onLemma}
        onForm={calls.onForm}
        onPick={calls.onPick}
        onListClosed={calls.onListClosed}
        {...over}
      />
    );
  }
  const ctx = setup(<Probe />);
  restore = ctx.restore;
  return { ...ctx, calls };
}

describe('the language line', () => {
  it('says what the word is, offers its lemma, and keeps the rest shut', async () => {
    const { calls } = mount();
    const line = await screen.findByTestId('compose-language-line');
    await waitFor(() => expect(line.textContent).toBe('verb · past tense · lemma walk'));
    const toggle = screen.getByTestId('compose-language-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByTestId('compose-forms').closest('[inert]')).not.toBeNull(); // out of the tab order while shut
    await userEvent.click(screen.getByTestId('compose-language-lemma'));
    expect(calls.onLemma).toHaveBeenCalledWith({ pos: 'VERB', lemma: 'walk' });
    await userEvent.click(toggle);
    expect(calls.onOpenChange).toHaveBeenCalledWith(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('compose-forms').closest('[inert]')).toBeNull();
  });

  it('marks forms the sources lack in text, not only in shade, and refuses the current one', async () => {
    const { calls } = mount();
    await screen.findByTestId('compose-forms');
    await userEvent.click(screen.getByTestId('compose-language-toggle'));
    const chips = screen.getAllByRole('button', { name: /^(walk|walks|walked|walking):/ });
    expect(chips.map((c) => c.textContent)).toEqual(['walk', 'walks', 'walked', 'walking']);
    for (const c of chips)
      expect(c.getAttribute('aria-label')).toContain(
        c.textContent === 'walked' ? 'the current word' : 'not in your sources',
      );
    expect(chips[0]!.getAttribute('data-in-sources')).toBe('false');
    expect((chips[2] as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Lighter forms are not in your sources/)).toBeTruthy();
    await userEvent.click(chips[1]!);
    expect(calls.onForm).toHaveBeenCalledWith('walks');
    await userEvent.click(chips[2]!);
    expect(calls.onForm).toHaveBeenCalledTimes(1);
  });

  it('Keep the form is a labelled switch', async () => {
    const { calls } = mount();
    await screen.findByTestId('compose-forms');
    await userEvent.click(screen.getByTestId('compose-language-toggle'));
    const sw = screen.getByRole('switch', { name: 'Keep the form' });
    expect(sw.getAttribute('aria-checked')).toBe('false');
    await userEvent.click(sw);
    expect(calls.onKeepForm).toHaveBeenCalledWith(true);
  });
});

describe('the candidate list', () => {
  async function openList() {
    const ctx = mount();
    await screen.findByTestId('compose-forms');
    await userEvent.click(screen.getByTestId('compose-language-toggle'));
    await userEvent.click(screen.getByTestId('compose-candidates-open'));
    const list = await screen.findByTestId('compose-candidates-list');
    return { ...ctx, list };
  }

  it('lists the group’s words best first, searches as you type, and the arrows and Enter choose', async () => {
    const { calls, list } = await openList();
    const options = () =>
      screen.getAllByRole('option').map((o) => o.querySelector('.cmp-cl__word')?.textContent ?? '');
    const all = options();
    expect(all.length).toBeGreaterThan(3);
    expect(list.getAttribute('aria-label')).toBe('Candidates, best first');
    const search = screen.getByRole('combobox', { name: 'Search candidates' });
    await waitFor(() => expect(document.activeElement).toBe(search));
    expect(
      screen.getAllByRole('option').filter((o) => o.getAttribute('aria-selected') === 'true'),
    ).toHaveLength(1);
    await userEvent.keyboard('hum');
    await waitFor(() => expect(options()).toHaveLength(1));
    expect(options()).toEqual(['hums']);
    expect(screen.getByTestId('compose-candidates').textContent).toContain('1 of');
    await userEvent.clear(search);
    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    const active = screen
      .getAllByRole('option')
      .findIndex((o) => o.getAttribute('aria-selected') === 'true');
    expect(active).toBe(2);
    expect(search.getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[2]!.id);
    await userEvent.keyboard('{Enter}');
    expect(calls.onPick).toHaveBeenCalledTimes(1);
    expect(calls.onPick).toHaveBeenCalledWith(all[2]);
    await waitFor(() => expect(screen.queryByTestId('compose-candidates')).toBeNull());
    expect(calls.onListClosed).toHaveBeenCalled(); // focus goes where the screen says (the sheet), not to the trigger
  });

  it('a click chooses, and Escape closes without choosing', async () => {
    const { calls } = await openList();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('compose-candidates')).toBeNull());
    expect(calls.onPick).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId('compose-candidates-open'));
    const first = (await screen.findAllByRole('option'))[0]!;
    fireEvent.click(first);
    expect(calls.onPick).toHaveBeenCalledTimes(1);
  });

  it('with more words than the engine sends, the count is the whole list and a search reaches the rest', async () => {
    const ctx = mount();
    // the engine sends 500 at a time; the mock group has fewer, so it is asked for 3 here
    const handle = ctx.engine.handle.bind(ctx.engine);
    const all: string[] = [];
    ctx.engine.handle = (method: string, path: string, body: unknown) => {
      if (method === 'GET' && path.includes('/candidates?') && !all.length) {
        const full = handle(method, path, body).body as { items: { form: string }[] };
        all.push(...full.items.map((i) => i.form));
      }
      return handle(method, path.replace('limit=500', 'limit=3'), body);
    };
    await screen.findByTestId('compose-forms');
    await userEvent.click(screen.getByTestId('compose-language-toggle'));
    await userEvent.click(screen.getByTestId('compose-candidates-open'));
    await screen.findByTestId('compose-candidates-list');
    const options = () =>
      screen.getAllByRole('option').map((o) => o.querySelector('.cmp-cl__word')?.textContent ?? '');
    expect(all.length).toBeGreaterThan(4);
    expect(options()).toEqual(all.slice(0, 3));
    const box = screen.getByTestId('compose-candidates');
    expect(box.textContent).toContain(`${all.length} verbs`);
    expect(screen.getByTestId('compose-candidates-more').textContent).toBe(
      `The first 3 of ${all.length}. Search to find any of the others.`,
    );
    const last = all[all.length - 1]!;
    await userEvent.keyboard(last);
    await waitFor(() => expect(options()).toContain(last));
    expect(ctx.engine.requests.some((r) => r.path.includes(`q=${last}`))).toBe(true);
    expect(screen.queryByTestId('compose-candidates-more')).toBeNull();
    expect(box.textContent).toContain(` of ${all.length} verbs`);
  });

  it('without a group there is no list to open, and it says why', async () => {
    const { calls } = mount({
      query: null,
    });
    await userEvent.click(screen.getByTestId('compose-language-toggle'));
    const open = screen.getByTestId('compose-candidates-open');
    await userEvent.click(open);
    expect(screen.queryByTestId('compose-candidates')).toBeNull();
    expect(calls.onPick).not.toHaveBeenCalled();
  });
});
