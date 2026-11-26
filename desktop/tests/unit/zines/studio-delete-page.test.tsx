// Delete never takes a whole page by accident: the page strip's Delete needs the page itself to be the selected thing.
import '../ui/dom';
import { QueryClient } from '@tanstack/react-query';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import { blankPage, newShapeFrame } from '../../../src/features/zines/model';
import type { Frame, Page, ZineV2 } from '../../../src/features/zines/model';
import { useDoc, useView } from '../../../src/features/zines/store';
import { PagesStrip } from '../../../src/features/zines/studio/PagesStrip';
import { directMockApi } from '../../contract/helpers';

const shape = (id: string): Frame => ({
  ...newShapeFrame({ x: 0.1, y: 0.1, w: 0.3, h: 0.2 }, 'rect', '#111111'),
  id,
});
const pg = (id: string, frames: Frame[]): Page => ({ ...blankPage(id), frames });

function load() {
  useDoc.getState().load({
    id: 'zine_d',
    title: 'T',
    description: '',
    format: 'reader',
    page_size: 'A6',
    custom_mm: null,
    revision: 0,
    version: 2,
    riso: { enabled: false, inks: [], paper: '#F7F3EA' },
    created_at: '',
    updated_at: '',
    page_count: 2,
    export_count: 0,
    finished_size_mm: { w_mm: 105, h_mm: 148 },
    pages: [pg('p1', [shape('text'), shape('rot')]), pg('p2', [])],
  } as unknown as ZineV2);
  useView.setState({ editingId: null, previewMode: 'none', tool: 'select' });
}
const mount = () =>
  render(
    <ApiProvider
      api={directMockApi().api}
      queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <PagesStrip />
    </ApiProvider>,
  );

const stripButton = () =>
  waitFor(() => {
    const b = document.querySelector<HTMLElement>('.studio-strip__btn');
    if (!b) throw new Error('no strip');
    return b;
  });
beforeEach(load);
afterEach(() => {
  document.body.innerHTML = '';
});

describe('Delete on the page strip', () => {
  it('does not delete the page while frames are selected', async () => {
    mount();
    const btn = await stripButton();
    btn.focus();
    useDoc.getState().select(['text']);
    fireEvent.keyDown(btn, { key: 'Delete' });
    expect(useDoc.getState().pages).toHaveLength(2);
  });

  it('deletes the page when the page is the selected thing', async () => {
    mount();
    const btn = await stripButton();
    btn.focus();
    fireEvent.keyDown(btn, { key: 'Delete' });
    expect(useDoc.getState().pages).toHaveLength(1);
  });
});
