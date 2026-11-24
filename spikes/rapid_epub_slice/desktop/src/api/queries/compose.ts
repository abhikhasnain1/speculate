import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, unwrap } from '../client';
import { useApi } from '../provider';
import type {
  CreateTextIn,
  CreateVariantIn,
  CycleVariantIn,
  EditVariantIn,
  TextPatch,
  VariantPatch,
} from '../types';
import { invalidateEntity } from './invalidate';
import { joinActiveProject } from './joinProject';
import { qk } from './keys';

// ---- texts
export function useTexts(filters: { q?: string; tag?: string } = {}) {
  const api = useApi();
  return useQuery({
    queryKey: qk.texts.list(filters),
    queryFn: async ({ signal }) =>
      unwrap(await api.listTexts(filters.q ?? '', filters.tag ?? '', { signal })).texts,
  });
}
export function useText(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: qk.texts.detail(id ?? ''),
    enabled: Boolean(id),
    queryFn: async ({ signal }) => unwrap(await api.getText(id!, { signal })).text,
  });
}
export function useCreateText() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: CreateTextIn) => unwrap(await api.createText(body)).text,
    onSuccess: async (t) => {
      await joinActiveProject(api, qc, [{ kind: 'text', id: t.id }]);
      return invalidateEntity(qc, 'text');
    },
  });
}
/** Every TXT or Markdown file in a folder becomes a text. `preview` only reports what would happen. */
export function useImportTextsFolder() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { path: string; preview?: boolean }) =>
      unwrap(await api.importTextsFolder(v.path, v.preview ?? false)),
    onSuccess: async (out) => {
      if (out.preview) return;
      await joinActiveProject(
        api,
        qc,
        out.texts.map((t) => ({ kind: 'text', id: t.id })),
      );
      return invalidateEntity(qc, 'text');
    },
  });
}
export function usePatchText() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; fields: TextPatch }) =>
      unwrap(await api.patchText(v.id, v.fields)).text,
    onSuccess: () => invalidateEntity(qc, 'text'),
  });
}
export function useDeleteText() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => unwrap(await api.deleteText(id)),
    onSuccess: () => invalidateEntity(qc, 'text'),
  });
}

// ---- variants. Edits carry `expected_revision`; a stale one rejects with a RevisionConflictError.
export function useVariant(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: qk.variants.detail(id ?? ''),
    enabled: Boolean(id),
    queryFn: async ({ signal }) => unwrap(await api.getVariant(id!, { signal })).variant,
  });
}
/** One revision of a variant (immutable once written). Disabled until both arguments are known. */
export function useVariantAt(id: string | null | undefined, revision: number | null | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: qk.variants.at(id ?? '', revision ?? -1),
    enabled: Boolean(id) && typeof revision === 'number',
    queryFn: async ({ signal }) =>
      unwrap(await api.getVariantAt(id!, revision!, { signal })).variant,
    staleTime: Infinity,
    // a missing revision is an answer, not a glitch
    retry: (count, e) => !(e instanceof ApiError && e.status < 500) && count < 2,
  });
}
export function useVariantChanges(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: qk.variants.changes(id ?? ''),
    enabled: Boolean(id),
    queryFn: async ({ signal }) => unwrap(await api.variantChanges(id!, { signal })).changes,
  });
}
export function useCreateVariant() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { textId: string; body?: CreateVariantIn }) =>
      unwrap(await api.createVariant(v.textId, v.body)).variant,
    onSuccess: async (variant) => {
      await joinActiveProject(api, qc, [{ kind: 'variant', id: variant.id }]);
      return invalidateEntity(qc, 'variant');
    },
  });
}
export function usePatchVariant() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; fields: VariantPatch }) =>
      unwrap(await api.patchVariant(v.id, v.fields)).variant,
    onSuccess: () => invalidateEntity(qc, 'variant'),
  });
}
export function useDeleteVariant() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => unwrap(await api.deleteVariant(id)),
    onSuccess: () => invalidateEntity(qc, 'variant'),
  });
}
export function useTagVariant() {
  const api = useApi();
  return useMutation({ mutationFn: async (id: string) => unwrap(await api.tagVariant(id)) });
}
export function useEditVariant() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; body: EditVariantIn }) =>
      unwrap(await api.editVariant(v.id, v.body)),
    onSuccess: () => invalidateEntity(qc, 'variant'),
  });
}
export function useCycleVariant() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; body: CycleVariantIn }) =>
      unwrap(await api.cycleVariant(v.id, v.body)),
    onSuccess: () => invalidateEntity(qc, 'variant'),
  });
}
export function useSetPageBreaks() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; expectedRevision: number; offsets: number[] }) =>
      unwrap(await api.setPageBreaks(v.id, v.expectedRevision, v.offsets)),
    onSuccess: () => invalidateEntity(qc, 'variant'),
  });
}
export function useUndoVariant() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; expectedRevision?: number }) =>
      unwrap(await api.undoVariant(v.id, v.expectedRevision)),
    onSuccess: () => invalidateEntity(qc, 'variant'),
  });
}
