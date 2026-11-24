// New items join the active project while its filter is on. Every path that makes a library item calls
// `joinActiveProject` once the engine has made it, so the new thing is not hidden by the filter it was made under.
// With no active project, or one that holds nothing yet (so it filters nothing), nothing joins.
import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import type { Api } from '../index';
import { useApi } from '../provider';
import type { Project, ProjectItemKind } from '../types';
import { prefsStore } from '../../shell/prefs';
import { toast } from '../../ui';
import { invalidateEntity } from './invalidate';
import { qk } from './keys';

export interface NewItem {
  kind: ProjectItemKind;
  id: string;
}

/** The active project when it is filtering the library (it has at least one live item), else null. */
async function filteringProject(api: Api, qc: QueryClient): Promise<Project | null> {
  const id = prefsStore.get().activeProjectId;
  if (!id) return null;
  let projects = qc.getQueryData<Project[]>(qk.projects.list());
  if (!projects) {
    const r = await api.listProjects();
    if (!r.ok) return null;
    projects = r.data.projects;
  }
  const p = projects.find((x) => x.id === id && !x.deleted_at);
  return p && p.items.some((i) => !i.trashed && !i.missing) ? p : null;
}

/**
 * Adds freshly made items to the active project when it is filtering. Never throws: the items exist either way. A
 * failure shows its own toast and the library stays as it was.
 */
export async function joinActiveProject(
  api: Api,
  qc: QueryClient,
  items: readonly NewItem[],
): Promise<void> {
  if (items.length === 0) return;
  try {
    const project = await filteringProject(api, qc);
    if (!project) return;
    const res = await api.addProjectItems(project.id, items);
    await invalidateEntity(qc, 'project');
    const failed = !res.ok ? items.length : res.data.results.filter((r) => !r.ok).length;
    if (failed === 0) {
      toast({ title: `Added to “${project.name}”`, tone: 'success' });
    } else {
      const reason = !res.ok
        ? res.error.message
        : (res.data.results.find((r) => !r.ok)?.error?.message ?? undefined);
      toast({
        title: `Could not add to “${project.name}”`,
        description: reason,
        tone: 'danger',
      });
    }
  } catch (e) {
    toast({
      title: 'Could not add to the project',
      description: e instanceof Error ? e.message : undefined,
      tone: 'danger',
    });
  }
}

/** For components and hooks: the same call with the app's API and cache. */
export function useJoinActiveProject(): (items: readonly NewItem[]) => Promise<void> {
  const api = useApi();
  const qc = useQueryClient();
  return useCallback((items) => joinActiveProject(api, qc, items), [api, qc]);
}
