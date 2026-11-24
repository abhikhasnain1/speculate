import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unwrap } from '../client';
import { useApi } from '../provider';
import type { CreateLabelIn, LabelPatch } from '../types';
import { qk } from './keys';

// ---- saved labels (3B)
export function useLabels(dbId: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: qk.labels.list(dbId ?? ''),
    enabled: Boolean(dbId),
    queryFn: async ({ signal }) => unwrap(await api.listLabels(dbId!, { signal })).labels,
  });
}

/** One label with the ids of its examples and counter-examples. */
export function useLabel(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: qk.labels.detail(id ?? ''),
    enabled: Boolean(id),
    queryFn: async ({ signal }) => unwrap(await api.getLabel(id!, { signal })).label,
  });
}

/** The label's score for every passage (as percentiles), its counts and its top and bottom passages. */
export function useLabelScores(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: qk.labels.scores(id ?? ''),
    enabled: Boolean(id),
    staleTime: 30_000,
    queryFn: async ({ signal }) => unwrap(await api.labelScores(id!, { signal })),
  });
}

export function useCreateLabel() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { dbId: string; body: CreateLabelIn }) =>
      unwrap(await api.createLabel(v.dbId, v.body)).label,
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.labels.all }),
  });
}

export function usePatchLabel() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; fields: LabelPatch }) =>
      unwrap(await api.patchLabel(v.id, v.fields)).label,
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.labels.all }),
  });
}

export function useDeleteLabel() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => unwrap(await api.deleteLabel(id)),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.labels.all }),
  });
}
