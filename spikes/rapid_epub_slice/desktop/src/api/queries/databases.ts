import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unwrap } from '../client';
import { useApi } from '../provider';
import {
  TERMINAL_JOB_STATUSES,
  type BuildOptions,
  type CompareCellIn,
  type CreateDatabaseIn,
  type CreateGroupIn,
  type DatabasePatch,
  type GroupPatch,
  type KeywordsIn,
  type KeywordsOut,
  type MapGrouping,
  type MapLayoutRequest,
  type MapOut,
  type QueryIn,
  type RegionsOut,
} from '../types';
import { invalidateEntity } from './invalidate';
import { joinActiveProject } from './joinProject';
import { qk } from './keys';

// ---- databases
export function useDatabases(filters: { q?: string; tag?: string } = {}) {
  const api = useApi();
  return useQuery({
    queryKey: qk.databases.list(filters),
    queryFn: async ({ signal }) =>
      unwrap(await api.listDatabases(filters.q ?? '', filters.tag ?? '', { signal })).databases,
    // Embedding progress arrives by polling while any job is live, for every screen that shows the list
    // (Databases and Collections both draw an "Embedding N%" badge).
    refetchInterval: (query) =>
      (query.state.data ?? []).some(
        (d) => d.latest_job?.status === 'running' || d.latest_job?.status === 'queued',
      )
        ? EMBED_POLL_MS
        : false,
  });
}
/** How often the databases list refreshes while a database is embedding. */
export const EMBED_POLL_MS = 700;
export function useDatabase(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: qk.databases.detail(id ?? ''),
    enabled: Boolean(id),
    queryFn: async ({ signal }) => unwrap(await api.getDatabase(id!, { signal })).database,
  });
}
export function useCreateDatabase() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: CreateDatabaseIn) => unwrap(await api.createDatabase(body)),
    onSuccess: async (out) => {
      await joinActiveProject(api, qc, [{ kind: 'db', id: out.database.id }]);
      return invalidateEntity(qc, 'database', 'job');
    },
  });
}
export function useAddToDatabase() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; sourceIds: string[] }) =>
      unwrap(await api.addToDatabase(v.id, v.sourceIds)),
    onSuccess: () => invalidateEntity(qc, 'database', 'job'),
  });
}
export function useEmbedChanges() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => unwrap(await api.embedChanges(id)),
    onSuccess: () => invalidateEntity(qc, 'database', 'job'),
  });
}
/** Re-embeds a database's passages under other build options (hide names, the clustering vectors). */
export function useRebuildDatabase() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; options: BuildOptions }) =>
      unwrap(await api.rebuildDatabase(v.id, v.options)),
    onSuccess: () => invalidateEntity(qc, 'database', 'job'),
  });
}
/** Which sources of a database were cut with different exclusions than the ones they now save, and what would change. */
export function usePassageChanges(id: string | undefined, enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: ['databases', 'passage-changes', id ?? ''] as const,
    enabled: Boolean(id) && enabled,
    retry: false,
    queryFn: async ({ signal }) => unwrap(await api.getPassageChanges(id!, { signal })),
  });
}
/** Brings a database's passages in line with the saved exclusions: only passages whose text changed are embedded again. */
export function useRefreshPassages() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; sourceIds?: string[] }) =>
      unwrap(await api.refreshPassages(v.id, v.sourceIds)),
    onSuccess: () => invalidateEntity(qc, 'database', 'job'),
  });
}
export function usePatchDatabase() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; fields: DatabasePatch }) =>
      unwrap(await api.patchDatabase(v.id, v.fields)).database,
    onSuccess: () => invalidateEntity(qc, 'database'),
  });
}
export function useDeleteDatabase() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => unwrap(await api.deleteDatabase(id)),
    onSuccess: () => invalidateEntity(qc, 'database'),
  });
}

// ---- jobs: polled until they reach a terminal state, then the data they changed is refetched
export function useJob(id: string | undefined, intervalMs = 400) {
  const api = useApi();
  const qc = useQueryClient();
  return useQuery({
    queryKey: qk.jobs.detail(id ?? ''),
    enabled: Boolean(id),
    queryFn: async ({ signal }) => {
      const { job } = unwrap(await api.getJob(id!, { signal }));
      const was = qc.getQueryData<{ status: string }>(qk.jobs.detail(id!))?.status;
      const wasTerminal = TERMINAL_JOB_STATUSES.includes(was as never);
      // Once, when it finishes: refresh what the job changed (not the jobs family: that would refetch this query).
      if (TERMINAL_JOB_STATUSES.includes(job.status) && !wasTerminal)
        void Promise.all([
          qc.invalidateQueries({ queryKey: qk.databases.all }),
          qc.invalidateQueries({ queryKey: qk.zines.all }),
        ]);
      return job;
    },
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status && TERMINAL_JOB_STATUSES.includes(status) ? false : intervalMs;
    },
  });
}
export function useCancelJob() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => unwrap(await api.cancelJob(id)).job,
    onSuccess: () => invalidateEntity(qc, 'job'),
  });
}

// ---- chunks and map
export function useChunks(dbId: string | undefined, offset = 0, limit = 50) {
  const api = useApi();
  return useQuery({
    queryKey: qk.databases.chunks(dbId ?? '', offset, limit),
    enabled: Boolean(dbId),
    queryFn: async ({ signal }) => unwrap(await api.listChunks(dbId!, offset, limit, { signal })),
  });
}
export function useChunk(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: qk.chunks.detail(id ?? ''),
    enabled: Boolean(id),
    queryFn: async ({ signal }) => unwrap(await api.getChunk(id!, { signal })).chunk,
  });
}
/** The map's points, without edges: fast on any database size. */
export function useMap(
  dbId: string | undefined,
  layout: MapLayoutRequest = 'auto',
  grouping: MapGrouping = 'source',
) {
  const api = useApi();
  return useQuery<MapOut>({
    queryKey: [...qk.databases.map(dbId ?? ''), layout, grouping] as const,
    enabled: Boolean(dbId),
    staleTime: 60_000,
    // Switching layouts keeps the points on screen until the new ones arrive (another database starts empty).
    placeholderData: (prev, prevQuery) =>
      prevQuery && prevQuery.queryKey[2] === (dbId ?? '') ? prev : undefined,
    queryFn: async ({ signal }) =>
      unwrap(await api.getMap(dbId!, { signal, edges: false, layout, grouping })),
  });
}

/** The sources of a database with their fields, for the Filters panel. Refetched whenever a source changes. */
export function useFacets(dbId: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: qk.databases.facets(dbId ?? ''),
    enabled: Boolean(dbId),
    staleTime: 30_000,
    queryFn: async ({ signal }) => unwrap(await api.getFacets(dbId!, { signal })),
  });
}

/** How often the regions are asked for again while the layout that carries them is still being computed. */
export const REGIONS_POLL_MS = 1500;
/** Regions, outlines and labels of the 2D layout (the Overview and the 3D map's region labels). */
export function useRegions(
  dbId: string | undefined,
  enabled = true,
  grouping: MapGrouping = 'source',
) {
  const api = useApi();
  return useQuery<RegionsOut>({
    queryKey: [...qk.databases.regions(dbId ?? ''), grouping] as const,
    enabled: Boolean(dbId) && enabled,
    staleTime: 60_000,
    refetchInterval: (query) =>
      query.state.data?.status === 'computing' ? REGIONS_POLL_MS : false,
    queryFn: async ({ signal }) => unwrap(await api.getRegions(dbId!, { signal, grouping })),
  });
}

/** Distinctive words of a selection (the passages panel's Distinctive words). Null input: not asked for. */
export function useKeywords(dbId: string | undefined, input: KeywordsIn | null) {
  const api = useApi();
  return useQuery<KeywordsOut>({
    queryKey: ['observe', 'keywords', dbId ?? '', input],
    enabled: Boolean(dbId && input),
    staleTime: 60_000,
    placeholderData: (prev, prevQuery) =>
      prevQuery && prevQuery.queryKey[2] === (dbId ?? '') ? prev : undefined,
    queryFn: async ({ signal }) => unwrap(await api.getKeywords(dbId!, input!, { signal })),
  });
}

/** The nearest-neighbour edges for the 3D map, fetched on their own because the engine needs seconds for 20,000 points. */
export function useMapEdges(
  dbId: string | undefined,
  enabled: boolean,
  grouping: MapGrouping = 'source',
) {
  const api = useApi();
  return useQuery({
    queryKey: [...qk.databases.map(dbId ?? ''), 'edges', grouping] as const,
    enabled: Boolean(dbId) && enabled,
    staleTime: 60_000,
    // The edges are neighbours in the embeddings (point indices), the same for both layouts: ask for PCA, which is cached.
    queryFn: async ({ signal }) =>
      unwrap(await api.getMap(dbId!, { signal, layout: 'pca', grouping })).edges ?? [],
  });
}

// ---- observe
export function useQueryDatabase(dbId: string | undefined, input: QueryIn | null) {
  const api = useApi();
  return useQuery({
    queryKey: qk.observe.query(dbId ?? '', input),
    enabled: Boolean(dbId && input),
    queryFn: async ({ signal }) => unwrap(await api.queryDatabase(dbId!, input!, { signal })),
  });
}
export function useCompare(cells: CompareCellIn[] | null) {
  const api = useApi();
  return useQuery({
    queryKey: qk.observe.compare(cells),
    enabled: Boolean(cells && cells.length > 0),
    queryFn: async () => unwrap(await api.compare(cells!)),
  });
}

// ---- paragraph groups
export function useGroups(dbId = '') {
  const api = useApi();
  return useQuery({
    queryKey: qk.groups.list(dbId),
    queryFn: async ({ signal }) => unwrap(await api.listGroups(dbId, { signal })).groups,
  });
}
export function useGroup(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: qk.groups.detail(id ?? ''),
    enabled: Boolean(id),
    queryFn: async ({ signal }) => unwrap(await api.getGroup(id!, { signal })).group,
  });
}
export function useGroupLexicon(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: qk.groups.lexicon(id ?? ''),
    enabled: Boolean(id),
    queryFn: async ({ signal }) => unwrap(await api.groupLexicon(id!, { signal })),
  });
}
export function useCreateGroup() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: CreateGroupIn) => unwrap(await api.createGroup(body)).group,
    onSuccess: async (g) => {
      await joinActiveProject(api, qc, [{ kind: 'group', id: g.id }]);
      return invalidateEntity(qc, 'group');
    },
  });
}
export function usePatchGroup() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; fields: GroupPatch }) =>
      unwrap(await api.patchGroup(v.id, v.fields)).group,
    onSuccess: () => invalidateEntity(qc, 'group'),
  });
}
export function useDeleteGroup() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => unwrap(await api.deleteGroup(id)),
    onSuccess: () => invalidateEntity(qc, 'group'),
  });
}
