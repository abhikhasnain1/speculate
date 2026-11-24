// F75: inks can be tried freely. A click on an ink changes a draft (shown in the preview) and nothing else: no question,
// no request, the undo history stays. The colours convert once, when the draft is applied.
import '../ui/dom';
import { QueryClient } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import { createApi } from '../../../src/api';
import { blankPage } from '../../../src/features/zines/model';
import type { ZineV2 } from '../../../src/features/zines/model';
import { useDoc, useView } from '../../../src/features/zines/store';
import { act } from '../../../src/features/zines/studio/actions';
import { RisoPanel } from '../../../src/features/zines/studio/RisoPanel';

const INKS = [
  { id: 'blue', name: 'Blue', hex: '#0078BF', approx: true },
  { id: 'fluorescent_pink', name: 'Fluorescent Pink', hex: '#FF48B0', approx: true },
  { id: 'yellow', name: 'Yellow', hex: '#FFE800', approx: true },
];
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function zine(): ZineV2 {
  return {
    id: 'zine_t',
    title: 'Test zine',
    description: '',
    format: 'reader',
    page_size: 'A6',
    custom_mm: null,
    revision: 0,
    version: 2,
    riso: { enabled: true, inks: ['blue'], paper: '#F7F3EA' },
    created_at: '',
    updated_at: '',
    page_count: 1,
    export_count: 0,
    finished_size_mm: { w_mm: 105, h_mm: 148 },
    pages: [blankPage('p1')],
  };
}

function setup() {
  const patches: Record<string, unknown>[] = [];
  let current = zine();
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(new Request(input as string, init).url);
    if (url.pathname.endsWith('/riso-inks'))
      return json({ inks: INKS, max_inks: 3, default_paper: '#F7F3EA' });
    if (init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      patches.push(body);
      current = {
        ...current,
        riso: { ...current.riso, ...(body.riso as object) },
        revision: current.revision + 1,
      };
      return json({ zine: { ...current, riso_report: { changed_count: 3, changes: [] } } });
    }
    return json({ zine: current });
  };
  const api = createApi({ baseUrl: 'http://studio.test', fetch: fetchImpl });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <ApiProvider api={api} queryClient={queryClient}>
      <RisoPanel />
    </ApiProvider>,
  );
  return { patches };
}

beforeEach(() => {
  useDoc.getState().reset();
  useDoc.getState().load(zine());
  useView.setState({ risoDraft: null });
});

describe('trying inks (F75)', () => {
  it('a click on an ink asks nothing, sends nothing and keeps the undo history', async () => {
    act.create('shape', { x: 0.1, y: 0.1, w: 0.3, h: 0.3 });
    const undo = useDoc.getState().undoStack.length;
    expect(undo).toBeGreaterThan(0);
    const { patches } = setup();
    await userEvent.click(await screen.findByRole('button', { name: 'Yellow' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(patches).toHaveLength(0);
    expect(useDoc.getState().undoStack).toHaveLength(undo);
    expect(useView.getState().risoDraft?.inks).toEqual(['blue', 'yellow']);
    expect(screen.getByRole('button', { name: 'Yellow' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    // the zine itself is untouched until the draft is applied
    expect(useDoc.getState().zine?.riso.inks).toEqual(['blue']);
  });

  it('several clicks in a row are all kept, and going back to the zine inks drops the draft', async () => {
    setup();
    await userEvent.click(await screen.findByRole('button', { name: 'Yellow' }));
    await userEvent.click(screen.getByRole('button', { name: 'Fluorescent Pink' }));
    expect(useView.getState().risoDraft?.inks).toEqual(['blue', 'yellow', 'fluorescent_pink']);
    await userEvent.click(screen.getByRole('button', { name: 'Fluorescent Pink' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yellow' }));
    expect(useView.getState().risoDraft).toBeNull();
  });

  it('Apply inks converts once; Discard leaves the zine as it was', async () => {
    const { patches } = setup();
    await userEvent.click(await screen.findByRole('button', { name: 'Yellow' }));
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(useView.getState().risoDraft).toBeNull();
    expect(patches).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Fluorescent Pink' }));
    await userEvent.click(screen.getByRole('button', { name: 'Apply inks' }));
    await waitFor(() =>
      expect(useDoc.getState().zine?.riso.inks).toEqual(['blue', 'fluorescent_pink']),
    );
    expect(patches).toHaveLength(1);
    expect(patches[0]!.riso).toMatchObject({ inks: ['blue', 'fluorescent_pink'] });
    expect(useView.getState().risoDraft).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the last ink cannot be switched off', async () => {
    setup();
    await userEvent.click(await screen.findByRole('button', { name: 'Blue' }));
    expect(useView.getState().risoDraft).toBeNull();
  });
});
