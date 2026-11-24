import '../ui/dom';
import { QueryClient } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import { QueryBar } from '../../../src/features/observe/components/QueryBar';
import { resetObserveStore, useObserveStore } from '../../../src/features/observe/store';
import { directMockApi } from '../../contract/helpers';
import type { Group } from '../../../src/api/types';

const LONG =
  'The Collected Correspondence and Unpublished Field Notebooks of an Itinerant Harbour Pilot';
const SOURCES = [
  { id: 's1', title: LONG },
  { id: 's2', title: 'Harbour Lights' },
];
const GROUP = {
  id: 'g1',
  name: 'A saved group with a very long name that would not fit on one line of a narrow menu',
  member_count: 7,
  excluded_count: 1,
} as Group;

function Providers({ children }: { children: ReactNode }) {
  return (
    <ApiProvider
      api={directMockApi().api}
      queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {children}
    </ApiProvider>
  );
}

function bar(groups: Group[] = []) {
  render(
    <QueryBar
      choice="db:x"
      choices={[{ value: 'db:x', label: LONG }]}
      onChoose={() => undefined}
      dbId="x"
      sources={SOURCES}
      groups={groups}
      onSubmit={() => undefined}
      readOnly={false}
      busy={false}
    />,
    { wrapper: Providers },
  );
}
async function pickMore(name: string) {
  await userEvent.click(screen.getByTestId('more-modes'));
  await userEvent.click(await screen.findByRole('menuitem', { name }));
}

beforeEach(() => resetObserveStore());
afterEach(() => resetObserveStore());

describe('the new names', () => {
  it('More offers Distinctive passages and Outliers, and nothing is called a book', async () => {
    bar();
    await userEvent.click(screen.getByTestId('more-modes'));
    const names = (await screen.findAllByRole('menuitem')).map((m) => m.textContent);
    expect(names).toEqual(['Like these, not those', 'Distinctive passages', 'Outliers', 'Bridges']);
    expect(names.join(' ')).not.toMatch(/book|contrast|surprise/i);
  });

  it('Outliers says what it compares with, in the two agreed phrases', async () => {
    bar();
    await pickMore('Outliers');
    expect(screen.getByRole('radio', { name: 'Compared with nearby passages' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Compared with the whole source' })).toBeTruthy();
  });

  it('no mode, hint, panel or help text in the query bar says book', async () => {
    bar([GROUP]);
    const say = () => document.body.textContent ?? '';
    await userEvent.click(screen.getByRole('button', { name: 'Query guide' }));
    const guide = (await screen.findByRole('dialog', { name: 'Ways to search' })).textContent ?? '';
    expect(guide).not.toMatch(/\bbooks?\b/i);
    expect(guide).toContain('Distinctive passages');
    expect(guide).toContain('Outliers');
    await userEvent.keyboard('{Escape}');
    for (const mode of ['Like these, not those', 'Distinctive passages', 'Outliers']) {
      await pickMore(mode);
      expect(say()).not.toMatch(/\bbooks?\b/i);
      if (mode === 'Distinctive passages') {
        await userEvent.click(screen.getByRole('radio', { name: 'Chosen sources' }));
        expect(say()).not.toMatch(/\bbooks?\b/i);
      }
    }
  });

  it('the Distinctive passages panel asks for sources, and its errors say sources', async () => {
    bar();
    await pickMore('Distinctive passages');
    const panel = screen.getByTestId('contrast-panel');
    expect(within(panel).getByRole('group', { name: 'Find distinctive passages in' })).toBeTruthy();
    expect(within(panel).getByRole('radio', { name: 'Chosen sources' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(screen.getByTestId('query-message').textContent).toMatch(/source/);
    expect(screen.getByTestId('query-message').textContent).not.toMatch(/book/i);
  });
});

describe('long names are never cut off', () => {
  it('a source with a long title is listed in full, in a label that wraps', async () => {
    bar();
    await pickMore('Distinctive passages');
    const box = screen.getByRole('checkbox', { name: LONG });
    const label = box.closest('label')!;
    expect(label.textContent).toBe(LONG);
    expect(label.getAttribute('title')).toBeNull(); // nothing hidden that needs a tooltip
  });

  it('the Like these tray shows each passage with its whole source title, and labelled fields', async () => {
    bar([GROUP]);
    await pickMore('Like these, not those');
    useObserveStore.getState().addExample('x', 'like', {
      id: 'p1',
      text: 'The grey sea rolled in under a pale light.',
      source_title: LONG,
    });
    useObserveStore.getState().addExample('x', 'unlike', {
      id: 'p2',
      text: 'A lantern swung.',
      source_title: 'Harbour Lights',
    });
    const tray = await screen.findByTestId('examples-tray');
    const row = within(tray).getAllByTestId('example-chip-like')[0]!;
    expect(within(row).getByText(LONG)).toBeTruthy();
    expect(within(tray).getByRole('heading', { name: 'Like (1 of 20)' })).toBeTruthy();
    expect(within(tray).getByRole('heading', { name: 'Not like (1 of 20)' })).toBeTruthy();
    // the saved-group picker has a visible label and lists the full name
    expect(within(tray).getByText('Use a saved group as examples')).toBeTruthy();
    const trigger = within(tray).getByRole('combobox', { name: 'Use a saved group as examples' });
    expect(trigger.className).toContain('sp-select--wrap');
    await userEvent.click(trigger);
    const option = await screen.findByRole('option', { name: new RegExp(GROUP.name.slice(0, 20)) });
    expect(option.textContent).toContain(GROUP.name);
    expect(option.className).not.toContain('sp-select__label'); // the item itself is a normal menu item
    expect(document.querySelector('.sp-select__content--wrap')).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('option', { name: /A saved group/ })).toBeTruthy());
  });
});
