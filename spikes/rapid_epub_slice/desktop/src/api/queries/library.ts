import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unwrap } from '../client';
import { useApi } from '../provider';
import type {
  BuildOptions,
  CatalogOptions,
  Chunking,
  CollectionPatch,
  Exclusions,
  ImportFolderOptions,
  ProjectItemKind,
  ProjectPatch,
  SourcePatch,
  TrashKind,
} from '../types';
import { prefsStore } from '../../shell/prefs';
import { invalidateEntity } from './invalidate';
import { joinActiveProject } from './joinProject';

/** The first-run intro has done its job once something has been imported. */
function introDone(): void {
  if (prefsStore.get().firstRun) prefsStore.set({ firstRun: false });
}
import { qk } from './keys';

export function useModels() {
  const api = useApi();
  return useQuery({
    queryKey: qk.models(),
    queryFn: async ({ signal }) => unwrap(await api.listModels({ signal })),
  });
}

// ---- sources
export function useSources(filters: { q?: string; tag?: string } = {}) {
  const api = useApi();
  return useQuery({
    queryKey: qk.sources.list(filters),
    queryFn: async ({ signal }) =>
      unwrap(await api.listSources(filters.q ?? '', filters.tag ?? '', { signal })).sources,
  });
}
export function useSource(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: qk.sources.detail(id ?? ''),
    enabled: Boolean(id),
    queryFn: async ({ signal }) => unwrap(await api.getSource(id!, { signal })).source,
  });
}
export function useSourceText(id: string | undefined, offset = 0, limit = 4000) {
  const api = useApi();
  return useQuery({
    queryKey: qk.sources.text(id ?? '', offset, limit),
    enabled: Boolean(id),
    queryFn: async ({ signal }) => unwrap(await api.getSourceText(id!, offset, limit, { signal })),
  });
}
export function useImportSources() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (paths: string[]) => unwrap(await api.importSources(paths)),
    onSuccess: async (out) => {
      if (out.sources.length > 0) introDone();
      await joinActiveProject(
        api,
        qc,
        out.sources.map((s) => ({ kind: 'source', id: s.id })),
      );
      return invalidateEntity(qc, 'source');
    },
  });
}
export function useImportFolder() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { path: string } & ImportFolderOptions) =>
      unwrap(await api.importFolder(v.path, v)),
    onSuccess: async (out) => {
      if (out.sources.length > 0) introDone();
      await joinActiveProject(api, qc, [
        { kind: 'collection', id: out.collection.id },
        ...out.sources.map((s) => ({ kind: 'source' as const, id: s.id })),
      ]);
      return invalidateEntity(qc, 'source', 'collection');
    },
  });
}
/** What importing a folder would do: file counts, formats, books that come in two formats. Imports nothing. */
export function useFolderPreview(path: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: ['sources', 'folder-preview', path ?? ''] as const,
    enabled: Boolean(path),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => unwrap(await api.previewFolder(path!, { signal })),
  });
}
/** Import details from a CSV: with `apply: false` it only reports the matches. */
export function useImportDetails() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { path: string } & CatalogOptions) =>
      unwrap(await api.importDetails(v.path, v)),
    onSuccess: (out) => (out.applied ? invalidateEntity(qc, 'source') : undefined),
  });
}
/** Passages and words the sources will give when embedded, worked out from their text (not their file size). */
export function useEstimate(
  sourceIds: readonly string[],
  chunking: Chunking,
  model: string | undefined,
  enabled = true,
  options?: BuildOptions,
) {
  const api = useApi();
  return useQuery({
    queryKey: [
      'sources',
      'estimate',
      [...sourceIds].sort().join(','),
      chunking,
      model ?? '',
      options?.hide_names ?? false,
      options?.clustering ?? false,
    ] as const,
    enabled: enabled && sourceIds.length > 0,
    retry: false,
    queryFn: async ({ signal }) =>
      unwrap(await api.estimateSources([...sourceIds], chunking, model, { signal }, options)),
  });
}
/** What the shared cleanup step left out of a source, and why. */
export function useSourceCleanup(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: ['sources', 'cleanup', id ?? ''] as const,
    enabled: Boolean(id),
    queryFn: async ({ signal }) => unwrap(await api.getSourceCleanup(id!, { signal })),
  });
}
/**
 * The passage preview: cards, outline and markers for one source at one passage size, with the draft exclusions applied.
 * The previous answer stays on screen while the next one loads, so the cards never flash empty on a size change.
 */
export function usePassagePreview(
  id: string | undefined,
  chunking: Chunking,
  /** The draft to apply. `undefined` asks for the saved ones (the first answer for a source). */
  exclusions: Exclusions | null | undefined,
  model?: string,
) {
  const api = useApi();
  return useQuery({
    queryKey: [
      'sources',
      'passages',
      id ?? '',
      chunking,
      model ?? '',
      exclusions ?? 'saved',
    ] as const,
    enabled: Boolean(id),
    retry: false,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      unwrap(
        await api.previewPassages(
          id!,
          { chunking, exclusions, ...(model ? { model } : {}) },
          { signal },
        ),
      ),
  });
}
/** Saves what a source leaves out. Every database made from it reuses this. */
export function useSaveExclusions() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; exclusions: Exclusions | null }) =>
      unwrap(await api.saveExclusions(v.id, v.exclusions)),
    onSuccess: () => invalidateEntity(qc, 'source'),
  });
}
export function usePatchSource() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; fields: SourcePatch }) =>
      unwrap(await api.patchSource(v.id, v.fields)).source,
    onSuccess: () => invalidateEntity(qc, 'source'),
  });
}
export function useRelinkSource() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; path: string; acceptChanged?: boolean }) =>
      unwrap(await api.relinkSource(v.id, v.path, v.acceptChanged ?? false)).source,
    onSuccess: () => invalidateEntity(qc, 'source'),
  });
}
export function useVerifySource() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => unwrap(await api.verifySource(id)).source,
    onSuccess: () => invalidateEntity(qc, 'source'),
  });
}
export function useDeleteSource() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => unwrap(await api.deleteSource(id)),
    onSuccess: () => invalidateEntity(qc, 'source'),
  });
}

// ---- collections
export function useCollections() {
  const api = useApi();
  return useQuery({
    queryKey: qk.collections.list(),
    queryFn: async ({ signal }) => unwrap(await api.listCollections({ signal })).collections,
  });
}
export function useCollection(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: qk.collections.detail(id ?? ''),
    enabled: Boolean(id),
    queryFn: async ({ signal }) => unwrap(await api.getCollection(id!, { signal })).collection,
  });
}
export function useCreateCollection() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { name: string; description?: string; tags?: string[] }) =>
      unwrap(await api.createCollection(v.name, v.description, v.tags)).collection,
    onSuccess: async (c) => {
      await joinActiveProject(api, qc, [{ kind: 'collection', id: c.id }]);
      return invalidateEntity(qc, 'collection');
    },
  });
}
export function usePatchCollection() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; fields: CollectionPatch }) =>
      unwrap(await api.patchCollection(v.id, v.fields)).collection,
    onSuccess: () => invalidateEntity(qc, 'collection'),
  });
}
export function useDeleteCollection() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => unwrap(await api.deleteCollection(id)),
    onSuccess: () => invalidateEntity(qc, 'collection'),
  });
}
export function useAddCollectionMembers() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; sourceIds: string[] }) =>
      unwrap(await api.addCollectionMembers(v.id, v.sourceIds)).collection,
    onSuccess: () => invalidateEntity(qc, 'collection'),
  });
}
export function useRemoveCollectionMember() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; sourceId: string }) =>
      unwrap(await api.removeCollectionMember(v.id, v.sourceId)).collection,
    onSuccess: () => invalidateEntity(qc, 'collection'),
  });
}

// ---- projects
export function useProjects() {
  const api = useApi();
  return useQuery({
    queryKey: qk.projects.list(),
    queryFn: async ({ signal }) => unwrap(await api.listProjects({ signal })).projects,
  });
}
export function useProject(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: qk.projects.detail(id ?? ''),
    enabled: Boolean(id),
    queryFn: async ({ signal }) => unwrap(await api.getProject(id!, { signal })).project,
  });
}
export function useCreateProject() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { name: string; description?: string; tags?: string[] }) =>
      unwrap(await api.createProject(v.name, v.description, v.tags)).project,
    onSuccess: () => invalidateEntity(qc, 'project'),
  });
}
export function usePatchProject() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; fields: ProjectPatch }) =>
      unwrap(await api.patchProject(v.id, v.fields)).project,
    onSuccess: () => invalidateEntity(qc, 'project'),
  });
}
export function useDeleteProject() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => unwrap(await api.deleteProject(id)),
    onSuccess: () => invalidateEntity(qc, 'project'),
  });
}
export function useAddProjectItem() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { projectId: string; kind: ProjectItemKind; itemId: string }) =>
      unwrap(await api.addProjectItem(v.projectId, v.kind, v.itemId)).project,
    onSuccess: () => invalidateEntity(qc, 'project'),
  });
}
export function useRemoveProjectItem() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { projectId: string; kind: ProjectItemKind; itemId: string }) =>
      unwrap(await api.removeProjectItem(v.projectId, v.kind, v.itemId)).project,
    onSuccess: () => invalidateEntity(qc, 'project'),
  });
}

// ---- trash
export function useTrash() {
  const api = useApi();
  return useQuery({
    queryKey: qk.trash(),
    queryFn: async ({ signal }) => unwrap(await api.listTrash({ signal })).items,
  });
}
export function useRestoreTrash() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { kind: TrashKind; id: string }) =>
      unwrap(await api.restoreTrash(v.kind, v.id)),
    onSuccess: () => invalidateEntity(qc, 'trash'),
  });
}
