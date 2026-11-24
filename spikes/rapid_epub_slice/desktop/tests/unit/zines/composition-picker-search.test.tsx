// F77: the composition picker lists every text; a search box (title, poet, tag) finds one, texts with compositions first.
import '../ui/dom';
import { QueryClient } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import { CompositionPicker, filterTexts } from '../../../src/features/zines/studio/SourcePicker';
import { directMockApi } from '../../contract/helpers';

const texts = [
  { title: 'A Poison Tree', authors: ['William Blake'], tags: ['Poetry'], variant_count: 0 },
  { title: 'The Tyger', authors: ['William Blake'], tags: ['Poetry', 'Animals'], variant_count: 2 },
  { title: 'Daffodils', authors: ['William Wordsworth'], tags: ['Spring'], variant_count: 0 },
  { title: 'Hope is the thing', authors: ['Emily Dickinson'], tags: [], variant_count: 1 },
];

describe('filterTexts', () => {
  it('finds by title, poet or tag, in any case and any word order', () => {
    expect(filterTexts(texts, 'poison').map((t) => t.title)).toEqual(['A Poison Tree']);
    expect(filterTexts(texts, 'WORDSWORTH').map((t) => t.title)).toEqual(['Daffodils']);
    expect(filterTexts(texts, 'animals').map((t) => t.title)).toEqual(['The Tyger']);
    expect(filterTexts(texts, 'blake tree').map((t) => t.title)).toEqual(['A Poison Tree']);
    expect(filterTexts(texts, 'nothing like this')).toEqual([]);
  });
  it('puts texts with compositions first, and keeps the order otherwise', () => {
    expect(filterTexts(texts, '').map((t) => t.title)).toEqual([
      'The Tyger',
      'Hope is the thing',
      'A Poison Tree',
      'Daffodils',
    ]);
    expect(filterTexts(texts, 'blake').map((t) => t.title)).toEqual(['The Tyger', 'A Poison Tree']);
  });
});

describe('the picker', () => {
  it('has a search box that narrows the list and says when nothing matches', async () => {
    const { api } = directMockApi();
    render(
      <ApiProvider api={api} queryClient={new QueryClient()}>
        <CompositionPicker value={null} onPick={() => undefined} />
      </ApiProvider>,
    );
    await userEvent.click(screen.getByTestId('composition-picker'));
    const box = await screen.findByRole('searchbox', { name: 'Search texts' });
    const list = () => within(document.querySelector('.studio-pick') as HTMLElement);
    const before = list().getAllByRole('button').length;
    expect(before).toBeGreaterThan(1);
    await userEvent.type(box, 'zzzz');
    expect(await screen.findByTestId('pick-none')).toBeTruthy();
    await userEvent.clear(box);
    await userEvent.type(box, 'sea');
    const shown = list()
      .getAllByRole('button')
      .filter((b) => b.closest('li'));
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.length).toBeLessThan(before);
  });
});
