import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unwrap } from '../client';
import { useApi } from '../provider';
import type { CreateZineIn, ZinePatch } from '../types';
import { invalidateEntity } from './invalidate';
import { joinActiveProject } from './joinProject';
import { qk } from './keys';

export function useZines(q = '') {
  const api = useApi();
  return useQuery({
    queryKey: qk.zines.list(q),
    queryFn: async ({ signal }) => unwrap(await api.listZines(q, { signal })).zines,
  });
}
export function useZine(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: qk.zines.detail(id ?? ''),
    enabled: Boolean(id),
    queryFn: async ({ signal }) => unwrap(await api.getZine(id!, { signal })).zine,
  });
}
export function useZineExports(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: qk.zines.exports(id ?? ''),
    enabled: Boolean(id),
    queryFn: async ({ signal }) => unwrap(await api.listZineExports(id!, { signal })).exports,
  });
}
export function useCreateZine() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: CreateZineIn) => unwrap(await api.createZine(body)).zine,
    onSuccess: async (z) => {
      await joinActiveProject(api, qc, [{ kind: 'zine', id: z.id }]);
      return invalidateEntity(qc, 'zine');
    },
  });
}
/** Saves pages and settings. A stale `expected_revision` rejects with a RevisionConflictError. */
export function usePatchZine() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; fields: ZinePatch }) =>
      unwrap(await api.patchZine(v.id, v.fields)).zine,
    onSuccess: (zine) => {
      qc.setQueryData(qk.zines.detail(zine.id), zine);
      return invalidateEntity(qc, 'zine');
    },
  });
}
export function useDeleteZine() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => unwrap(await api.deleteZine(id)),
    onSuccess: () => invalidateEntity(qc, 'zine'),
  });
}
export function useAddZineAsset() {
  const api = useApi();
  return useMutation({
    mutationFn: async (v: { id: string; path: string }) =>
      unwrap(await api.addZineAsset(v.id, v.path)).asset,
  });
}
