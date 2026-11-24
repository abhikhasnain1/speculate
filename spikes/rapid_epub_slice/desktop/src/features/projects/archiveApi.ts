// Typed helpers for the project-archive endpoints (POST /v2/project-archives/*). They sit beside the Projects screen,
// like settings/dataApi.ts, and use the same ApiClient and error handling.
import { useQuery } from '@tanstack/react-query';
import { unwrap, type Api } from '../../api';
import { useApi } from '../../api/provider';
import type { Job } from '../../api/types';
import type { ArchivePreview, ExportPlan } from './archiveLogic';
import { ARCHIVE_EXTENSION } from './archiveLogic';

/** A job as the engine returns it, with the result a finished export or import carries. */
export type ArchiveJob = Job & { result?: Record<string, unknown> | null };

export const archiveKeys = {
  plan: (projectId: string) => ['project-archives', 'plan', projectId] as const,
  preview: (path: string) => ['project-archives', 'preview', path] as const,
};

export function archiveEndpoints(api: Api) {
  const c = api.client;
  return {
    plan: async (projectId: string, signal?: AbortSignal) =>
      unwrap(
        await c.request<ExportPlan>(
          'GET',
          `/v2/project-archives/export-plan?project_id=${encodeURIComponent(projectId)}`,
          undefined,
          { signal },
        ),
      ),
    startExport: async (
      projectId: string,
      path: string,
      includeBookFiles: boolean,
      includeThemeWords = false,
    ) =>
      unwrap(
        await c.request<{ job: ArchiveJob }>('POST', '/v2/project-archives/export', {
          project_id: projectId,
          path,
          include_book_files: includeBookFiles,
          include_theme_words: includeThemeWords,
        }),
      ).job,
    inspect: async (path: string, signal?: AbortSignal) =>
      unwrap(
        await c.request<ArchivePreview>('POST', '/v2/project-archives/inspect', { path }, { signal }),
      ),
    startImport: async (path: string) =>
      unwrap(await c.request<{ job: ArchiveJob }>('POST', '/v2/project-archives/import', { path })).job,
  };
}

export function useExportPlan(projectId: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: archiveKeys.plan(projectId ?? ''),
    enabled: Boolean(projectId),
    retry: false,
    gcTime: 0,
    queryFn: ({ signal }) => archiveEndpoints(api).plan(projectId!, signal),
  });
}

export function useArchivePreview(path: string | null) {
  const api = useApi();
  return useQuery({
    queryKey: archiveKeys.preview(path ?? ''),
    enabled: Boolean(path),
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
    queryFn: ({ signal }) => archiveEndpoints(api).inspect(path!, signal),
  });
}

interface ArchiveHooks {
  __archiveExportPath?: string;
  __archiveImportPath?: string;
}

/** Whether a file can be chosen: the desktop app always can; a test page can through `window.__archiveImportPath`. */
export function canChooseArchive(): boolean {
  const w = window as unknown as ArchiveHooks;
  return Boolean(window.speculate) || Boolean(w.__archiveExportPath) || Boolean(w.__archiveImportPath);
}

/** The Electron save dialog the app already uses for exports. Resolves to the chosen path, or null when cancelled. */
export async function chooseExportPath(defaultName: string): Promise<string | null> {
  const hook = (window as unknown as ArchiveHooks).__archiveExportPath;
  if (hook) return hook;
  return (
    (await window.speculate?.saveFile({
      title: 'Export project',
      defaultPath: defaultName,
      filters: [{ name: 'Speculate project', extensions: [ARCHIVE_EXTENSION] }],
    })) ?? null
  );
}

export async function chooseImportPath(): Promise<string | null> {
  const hook = (window as unknown as ArchiveHooks).__archiveImportPath;
  if (hook) return hook;
  const files = await window.speculate?.openFiles({
    title: 'Import a project',
    multiple: false,
    filters: [
      { name: 'Speculate project', extensions: [ARCHIVE_EXTENSION] },
      { name: 'All files', extensions: ['*'] },
    ],
  });
  return files?.[0] ?? null;
}
