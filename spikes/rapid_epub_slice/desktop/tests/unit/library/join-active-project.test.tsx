import { QueryClient } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import {
  useCreateCollection,
  useCreateText,
  useCreateVariant,
  useImportSources,
  useProjects,
  useSources,
} from '../../../src/api/queries';
import { prefsStore } from '../../../src/shell/prefs';
import { directMockApi } from '../../contract/helpers';

afterEach(() => prefsStore.set({ activeProjectId: null }));

async function setup(opts: { filtering: boolean; active?: boolean }) {
  const { api, engine } = directMockApi();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ApiProvider api={api} queryClient={queryClient}>
      {children}
    </ApiProvider>
  );
  const src = (await api.listSources()).ok ? await api.listSources() : null;
  const firstSource = src && src.ok ? src.data.sources[0]! : null;
  const created = await api.createProject('Salt');
  if (!created.ok) throw new Error('no project');
  const project = created.data.project;
  if (opts.filtering) await api.addProjectItem(project.id, 'source', firstSource!.id);
  if (opts.active !== false) prefsStore.set({ activeProjectId: project.id });
  return { api, engine, wrapper, project, queryClient };
}
const itemsOf = async (api: ReturnType<typeof directMockApi>['api'], id: string) => {
  const r = await api.getProject(id);
  if (!r.ok) throw new Error('no project');
  return r.data.project.items;
};

describe('new items join the active project while its filter is on', () => {
  it('a new collection joins a filtering project', async () => {
    const { api, wrapper, project } = await setup({ filtering: true });
    const hook = renderHook(() => ({ p: useProjects(), c: useCreateCollection() }), { wrapper });
    await waitFor(() => expect(hook.result.current.p.data).toBeDefined());
    let id = '';
    await act(async () => {
      id = (await hook.result.current.c.mutateAsync({ name: 'Fresh' })).id;
    });
    const items = await itemsOf(api, project.id);
    expect(items.some((i) => i.item_kind === 'collection' && i.item_id === id)).toBe(true);
  });

  it('imported sources join and stay visible in the filtered list', async () => {
    const { api, wrapper, project } = await setup({ filtering: true });
    const hook = renderHook(
      () => ({ p: useProjects(), s: useSources(), imp: useImportSources() }),
      { wrapper },
    );
    await waitFor(() => expect(hook.result.current.p.data).toBeDefined());
    const dir = (await import('../../contract/helpers')).makeFixtures();
    let ids: string[] = [];
    await act(async () => {
      const out = await hook.result.current.imp.mutateAsync([`${dir}/harbour.txt`]);
      ids = out.sources.map((s) => s.id);
    });
    expect(ids.length).toBe(1);
    const items = await itemsOf(api, project.id);
    expect(items.some((i) => i.item_kind === 'source' && i.item_id === ids[0])).toBe(true);
  });

  it('texts and variants join too', async () => {
    const { api, wrapper, project } = await setup({ filtering: true });
    const hook = renderHook(
      () => ({
        p: useProjects(),
        t: useCreateText(),
        v: useCreateVariant(),
      }),
      { wrapper },
    );
    await waitFor(() => expect(hook.result.current.p.data).toBeDefined());
    let textId = '';
    let variantId = '';
    await act(async () => {
      const t = await hook.result.current.t.mutateAsync({ title: 'A poem', text: 'one two three' });
      textId = t.id;
      variantId = (await hook.result.current.v.mutateAsync({ textId })).id;
    });
    const items = await itemsOf(api, project.id);
    expect(items.some((i) => i.item_kind === 'text' && i.item_id === textId)).toBe(true);
    expect(items.some((i) => i.item_kind === 'variant' && i.item_id === variantId)).toBe(true);
  });

  it('nothing joins when the project is empty (not filtering) or none is active', async () => {
    for (const o of [{ filtering: false }, { filtering: true, active: false }]) {
      const { api, wrapper, project } = await setup(o);
      const before = (await itemsOf(api, project.id)).length;
      const hook = renderHook(() => ({ p: useProjects(), c: useCreateCollection() }), { wrapper });
      await waitFor(() => expect(hook.result.current.p.data).toBeDefined());
      await act(async () => {
        await hook.result.current.c.mutateAsync({ name: 'Elsewhere' });
      });
      expect((await itemsOf(api, project.id)).length).toBe(before);
      prefsStore.set({ activeProjectId: null });
    }
  });

  it('a failed join still leaves the item made', async () => {
    const { api, wrapper, project } = await setup({ filtering: true });
    const real = api.addProjectItems;
    api.addProjectItems = async () => ({
      ok: false,
      status: 500,
      error: { code: 'boom', message: 'nope' },
    }) as never;
    const hook = renderHook(() => ({ p: useProjects(), c: useCreateCollection() }), { wrapper });
    await waitFor(() => expect(hook.result.current.p.data).toBeDefined());
    let id = '';
    await act(async () => {
      id = (await hook.result.current.c.mutateAsync({ name: 'Kept' })).id;
    });
    api.addProjectItems = real;
    expect((await api.getCollection(id)).ok).toBe(true);
    expect((await itemsOf(api, project.id)).some((i) => i.item_id === id)).toBe(false);
  });
});
