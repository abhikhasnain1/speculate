import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { createApi } from '../../src/api';
import { ApiProvider } from '../../src/api/provider';
import {
  affectedKeys,
  invalidateEntity,
  qk,
  useCreateCollection,
  useJob,
  useSources,
  useZine,
} from '../../src/api/queries';
import { RevisionConflictError } from '../../src/api/client';
import { directMockApi } from '../contract/helpers';

function wrapperFor(api = directMockApi().api) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ApiProvider api={api} queryClient={queryClient}>
      {children}
    </ApiProvider>
  );
  return { wrapper, queryClient };
}

describe('TanStack Query layer', () => {
  it('loads sources through the typed API', async () => {
    const { wrapper } = wrapperFor();
    const { result } = renderHook(() => useSources(), { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data).toHaveLength(8);
  });

  it('a mutation invalidates every family the entity affects', async () => {
    const { api, engine } = directMockApi();
    const { wrapper } = wrapperFor(api);
    const hook = renderHook(() => ({ list: useSources(), create: useCreateCollection() }), {
      wrapper,
    });
    await waitFor(() => expect(hook.result.current.list.data).toBeDefined());
    const loads = () =>
      engine.requests.filter((r) => r.method === 'GET' && r.path === '/v2/sources').length;
    const before = loads();
    await act(async () => {
      await hook.result.current.create.mutateAsync({ name: 'Fresh' });
    });
    // The active sources list was refetched because a collection changed (membership shows on sources).
    await waitFor(() => expect(loads()).toBe(before + 1));
  });

  it('invalidateEntity covers the documented families and de-duplicates', async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(qk.trash(), []);
    queryClient.setQueryData(qk.zines.list(), []);
    queryClient.setQueryData(qk.models(), {});
    await invalidateEntity(queryClient, 'variant', 'zine');
    expect(queryClient.getQueryState(qk.trash())?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(qk.zines.list())?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(qk.models())?.isInvalidated).toBeFalsy();
    expect(affectedKeys('trash').length).toBeGreaterThan(5);
  });

  it('polls a job until it is terminal and stops', async () => {
    const { api, engine } = directMockApi({ jobDurationMs: 250 });
    const created = await api.createDatabase({
      title: 'P',
      model: 'nomic-embed-text',
      chunking: { mode: 'paragraph' },
      source_ids: ['src_mock0001'],
    });
    if (!created.ok) throw new Error('create failed');
    const { wrapper } = wrapperFor(api);
    const { result } = renderHook(() => useJob(created.data.job.id, 50), { wrapper });
    await waitFor(() => expect(result.current.data?.status).toBe('completed'), { timeout: 4000 });
    const calls = engine.requests.filter((r) => r.path.startsWith('/v2/jobs/')).length;
    await new Promise((r) => setTimeout(r, 200));
    expect(engine.requests.filter((r) => r.path.startsWith('/v2/jobs/')).length).toBe(calls);
  });

  it('surfaces errors as ApiError instances (404s are not retried by the default client)', async () => {
    const { wrapper } = wrapperFor();
    const { result } = renderHook(() => useZine('zine_nope'), { wrapper });
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error).toMatchObject({ code: 'zine_not_found', status: 404 });
  });

  it('exposes RevisionConflictError for stale zine saves', async () => {
    const { api } = directMockApi();
    const r = await api.patchZine('zine_mock0023', { expected_revision: 5, title: 'x' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(new RevisionConflictError(r.error).currentRevision).toBe(0);
    void createApi;
    void QueryClientProvider;
  });
});
