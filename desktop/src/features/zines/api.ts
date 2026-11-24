// Zine v2 API calls the shared client lacks (version 2 bodies, layouts, riso inks, derivatives, impose).
// Query keys reuse the shared `zines` namespace so shell invalidation refreshes these too.
import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unwrap, useApi, qk, joinActiveProject } from '../compose/deps';
import type { ApiResult } from '../compose/deps';
import type {
  Frame,
  Page,
  RisoInkInfo,
  RisoReport,
  RisoSettings,
  ZineFormat,
  ZineV2,
} from './model';
import { RISO_CATALOGUE, catalogueMap } from './riso';
import type { Catalogue } from './riso';

export interface CreateZineV2 {
  title: string;
  description?: string;
  format: ZineFormat;
  page_size: string;
  custom_mm?: { w_mm: number; h_mm: number };
  pages?: Page[];
  riso?: Partial<RisoSettings>;
  version: 2;
}
export interface PatchZineV2 {
  expected_revision: number;
  title?: string;
  description?: string;
  format?: ZineFormat;
  page_size?: string;
  custom_mm?: { w_mm: number; h_mm: number } | null;
  pages?: Page[];
  riso?: Partial<RisoSettings>;
}
export interface LayoutInfo {
  id: string;
  description: string;
  frames: Frame[];
  params: string[];
}
export interface ZineExportRec {
  id: string;
  zine_id: string;
  revision: number;
  kind: 'reader' | 'imposed' | 'separations';
  paper: string | null;
  path: string;
  sha256: string;
  created_at: string;
}
export interface ImposeOut {
  export: ZineExportRec;
  exports: ZineExportRec[];
  format: string;
  pages: number;
  sheets: number;
  plates: number;
  output_pages: number;
  marks: boolean;
}

export function useZineEndpoints() {
  const { client } = useApi();
  return useMemo(() => endpoints(client), [client]);
}
function endpoints(client: ReturnType<typeof useApi>['client']) {
  return {
    client,
    create: (body: CreateZineV2): Promise<ApiResult<{ zine: ZineV2 }>> =>
      client.request('POST', '/v2/zines', body),
    get: (id: string, signal?: AbortSignal): Promise<ApiResult<{ zine: ZineV2 }>> =>
      client.request('GET', `/v2/zines/${id}?v=2`, undefined, { signal }),
    patch: (
      id: string,
      body: PatchZineV2,
    ): Promise<ApiResult<{ zine: ZineV2 & { riso_report?: RisoReport } }>> =>
      client.request('PATCH', `/v2/zines/${id}`, body),
    addPage: (
      id: string,
      body: {
        expected_revision: number;
        layout: string;
        index?: number;
        replace?: boolean;
        params?: Record<string, unknown>;
      },
    ): Promise<ApiResult<{ zine: ZineV2 }>> =>
      client.request('POST', `/v2/zines/${id}/pages`, body),
    upload: (
      id: string,
      path: string,
    ): Promise<ApiResult<{ asset: { sha256: string; width: number; height: number } }>> =>
      client.request('POST', `/v2/zines/${id}/assets`, { path }),
    impose: (id: string, body: Record<string, unknown>): Promise<ApiResult<ImposeOut>> =>
      client.request('POST', `/v2/zines/${id}/impose`, body),
  };
}

export function useZineList(q = '') {
  const { client } = useApi();
  return useQuery({
    queryKey: qk.zines.list(q),
    queryFn: async ({ signal }) =>
      unwrap(
        await client.request<{ zines: ZineV2[] }>(
          'GET',
          `/v2/zines?v=2${q ? `&q=${encodeURIComponent(q)}` : ''}`,
          undefined,
          { signal },
        ),
      ).zines,
  });
}
/** The full zine (pages included). The studio keeps its own copy once loaded; this is the first fetch. */
export function useZineDetail(id: string | undefined) {
  const ep = useZineEndpoints();
  return useQuery({
    queryKey: [...qk.zines.detail(id ?? ''), 'v2'],
    enabled: Boolean(id),
    queryFn: async ({ signal }) => unwrap(await ep.get(id!, signal)).zine,
    staleTime: 0,
    gcTime: 0,
  });
}
/** Detail used by the library for covers: shares the cache with the studio's first fetch. */
export function useZineCover(id: string, enabled: boolean) {
  const ep = useZineEndpoints();
  return useQuery({
    queryKey: [...qk.zines.detail(id), 'v2'],
    enabled,
    queryFn: async ({ signal }) => unwrap(await ep.get(id, signal)).zine,
    staleTime: 10_000,
  });
}

/** The ink catalogue the engine serves (its own copy until it answers): the one source for every screen colour. */
export function useCatalogue(): Catalogue {
  const inks = useRisoInks().data;
  return useMemo(() => catalogueMap(inks?.inks), [inks]);
}

export function useRisoInks() {
  const { client } = useApi();
  return useQuery({
    queryKey: ['zines', 'riso-inks'],
    queryFn: async ({ signal }) =>
      unwrap(
        await client.request<{ inks: RisoInkInfo[]; max_inks: number; default_paper: string }>(
          'GET',
          '/v2/zines/riso-inks',
          undefined,
          { signal },
        ),
      ),
    staleTime: Infinity,
    placeholderData: { inks: [...RISO_CATALOGUE], max_inks: 3, default_paper: '#F7F3EA' },
  });
}

export function useLayouts(w: number, h: number) {
  const { client } = useApi();
  return useQuery({
    queryKey: ['zines', 'layouts', Math.round(w), Math.round(h)],
    queryFn: async ({ signal }) =>
      unwrap(
        await client.request<{ layouts: LayoutInfo[] }>(
          'GET',
          `/v2/zines/layouts?width_mm=${Math.round(w * 10) / 10}&height_mm=${Math.round(h * 10) / 10}`,
          undefined,
          { signal },
        ),
      ).layouts,
    staleTime: Infinity,
  });
}

export function useCreateZineV2() {
  const ep = useZineEndpoints();
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: CreateZineV2) => unwrap(await ep.create(body)).zine,
    onSuccess: async (z) => {
      await joinActiveProject(api, qc, [{ kind: 'zine', id: z.id }]);
      return qc.invalidateQueries({ queryKey: qk.zines.all });
    },
  });
}

export function useZineExports(id: string | undefined) {
  const { client } = useApi();
  return useQuery({
    queryKey: qk.zines.exports(id ?? ''),
    enabled: Boolean(id),
    queryFn: async ({ signal }) =>
      unwrap(
        await client.request<{ exports: ZineExportRec[] }>(
          'GET',
          `/v2/zines/${id}/exports`,
          undefined,
          { signal },
        ),
      ).exports,
  });
}

/** Query string for a derivative of an uploaded picture. */
export function assetPath(
  id: string,
  q: {
    filter?: string;
    separate?: string;
    mode?: string;
    inks?: readonly string[];
    cell?: number;
    maxEdge?: number;
  } = {},
): string {
  const p: string[] = [];
  if (q.filter && q.filter !== 'none') p.push(`filter=${encodeURIComponent(q.filter)}`);
  if (q.separate) p.push(`separate=${encodeURIComponent(q.separate)}`);
  if (q.mode) p.push(`mode=${q.mode}`);
  if (q.inks?.length) p.push(`inks=${q.inks.join(',')}`);
  if (q.cell) p.push(`cell=${q.cell}`);
  if (q.maxEdge) p.push(`max_edge=${q.maxEdge}`);
  return `/v2/zines/assets/${id}${p.length ? `?${p.join('&')}` : ''}`;
}
