// The tag registry (engine S2): /v2/tags. The shared client has no methods for it, so they live here.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { unwrap } from '../../api/client';
import { useApi } from '../../api/provider';
import { invalidateEntity } from '../../api/queries';

export type TagKind = 'source' | 'collection' | 'db' | 'text' | 'project';
export const TAG_KINDS: readonly { kind: TagKind; label: string }[] = [
  { kind: 'source', label: 'Sources' },
  { kind: 'collection', label: 'Collections' },
  { kind: 'db', label: 'Databases' },
  { kind: 'text', label: 'Texts' },
  { kind: 'project', label: 'Projects' },
];

export interface TagInfo {
  name: string;
  color: string | null;
  created_at: string;
  counts: Partial<Record<TagKind, number>>;
  total: number;
}
export interface TagItemRef {
  kind: TagKind;
  id: string;
}
export interface TagPatchOut {
  tag: TagInfo;
  merged: boolean;
  affected: TagItemRef[];
}
export interface TagDeleteOut {
  name: string;
  color: string | null;
  deleted: boolean;
  affected: TagItemRef[];
  affected_ids: string[];
}
export interface TagRestoreOut {
  tag: TagInfo;
  restored: TagItemRef[];
  restored_ids: string[];
  merged: boolean;
}

export const tagsKey = ['tags'] as const;
const enc = (name: string) => encodeURIComponent(name);

/** Every library list that shows tags goes stale when the registry changes. */
export function invalidateTags(qc: QueryClient): Promise<void> {
  return Promise.all([
    qc.invalidateQueries({ queryKey: tagsKey }),
    invalidateEntity(qc, 'source', 'collection', 'database', 'text', 'project'),
  ]).then(() => undefined);
}

export function useTags() {
  const api = useApi();
  return useQuery({
    queryKey: [...tagsKey, 'list'],
    queryFn: async ({ signal }) => {
      const out = unwrap(
        await api.client.request<{ tags: TagInfo[] }>('GET', '/v2/tags', undefined, { signal }),
      );
      return out.tags;
    },
  });
}

export function useCreateTag() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { name: string; color?: string | null }) =>
      unwrap(await api.client.request<{ tag: TagInfo }>('POST', '/v2/tags', v)).tag,
    onSuccess: () => qc.invalidateQueries({ queryKey: tagsKey }),
  });
}

export function usePatchTag() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { name: string; fields: { name?: string; color?: string | null } }) =>
      unwrap(await api.client.request<TagPatchOut>('PATCH', `/v2/tags/${enc(v.name)}`, v.fields)),
    onSuccess: () => invalidateTags(qc),
  });
}

export function useDeleteTag() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) =>
      unwrap(await api.client.request<TagDeleteOut>('DELETE', `/v2/tags/${enc(name)}`)),
    onSuccess: () => invalidateTags(qc),
  });
}

export function useRestoreTag() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) =>
      unwrap(await api.client.request<TagRestoreOut>('POST', `/v2/tags/${enc(name)}/restore`)),
    onSuccess: () => invalidateTags(qc),
  });
}
