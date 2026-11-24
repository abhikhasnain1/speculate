// Typed helpers for the S9b engine endpoints (GET/POST /v2/data*, GET /v2/notices*). They live here, not in
// src/api/endpoints.ts, because that file belongs to another phase; they use the same ApiClient and error handling.
import { useQuery } from '@tanstack/react-query';
import { unwrap, type Api } from '../../api';
import { useApi } from '../../api/provider';

export interface DataInfo {
  path: string;
  exists: boolean;
  schema_version: number;
  latest_schema_version: number;
  size_bytes: number;
  file_count: number;
  backup_version: number;
}
export interface BackupResult {
  path: string;
  size_bytes: number;
  file_count: number;
  schema_version: number;
  created_at: string;
}
export interface RestoreSummary {
  backup_path: string;
  backup_version: number;
  schema_version: number;
  created_at: string | null;
  file_count: number;
  total_bytes: number;
  needs_migration: boolean;
  restored: boolean;
  previous_path?: string;
  path?: string;
}
export interface NoticeComponent {
  name: string;
  version: string;
  license: string;
  ecosystem: string;
  url: string;
  text_id: string | null;
}
export interface NoticesOut {
  available: boolean;
  product?: string;
  build_id?: string | null;
  generated_at?: string | null;
  components: NoticeComponent[];
}

export const dataKeys = {
  info: ['settings', 'data'] as const,
  notices: ['settings', 'notices'] as const,
};

export function dataEndpoints(api: Api) {
  const c = api.client;
  return {
    info: async (signal?: AbortSignal) =>
      unwrap(await c.request<DataInfo>('GET', '/v2/data', undefined, { signal })),
    backup: async (path: string, overwrite = false) =>
      unwrap(await c.request<BackupResult>('POST', '/v2/data/backup', { path, overwrite })),
    inspectBackup: async (path: string) =>
      unwrap(await c.request<RestoreSummary>('POST', '/v2/data/restore', { path, dry_run: true })),
    restore: async (path: string) =>
      unwrap(await c.request<RestoreSummary>('POST', '/v2/data/restore', { path, confirm: true })),
    notices: async (signal?: AbortSignal) =>
      unwrap(await c.request<NoticesOut>('GET', '/v2/notices', undefined, { signal })),
    noticeText: async (id: string) =>
      unwrap(
        await c.request<{ id: string; text: string }>(
          'GET',
          `/v2/notices/${encodeURIComponent(id)}`,
        ),
      ),
  };
}

export function useDataInfo() {
  const api = useApi();
  return useQuery({
    queryKey: dataKeys.info,
    queryFn: ({ signal }) => dataEndpoints(api).info(signal),
  });
}

export function useNotices() {
  const api = useApi();
  return useQuery({
    queryKey: dataKeys.notices,
    queryFn: ({ signal }) => dataEndpoints(api).notices(signal),
    staleTime: Infinity,
  });
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v >= 10 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}
