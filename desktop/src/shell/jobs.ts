import { useEffect, useMemo } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { unwrap } from '../api/client';
import { useApi } from '../api/provider';
import { useDatabases } from '../api/queries';
import { qk } from '../api/queries';
import { TERMINAL_JOB_STATUSES } from '../api/types';
import type { Job } from '../api/types';
import { navigate } from '../app/router';
import { importSummary, projectRoute } from '../features/projects/archiveLogic';
import type { ImportResult } from '../features/projects/archiveLogic';
import { toast } from '../ui';
import { createStore } from './store';

const tracked = createStore<{ ids: string[]; dismissed: string[] }>({ ids: [], dismissed: [] });

/** Show a job (an id returned by an API call) in the jobs indicator and sheet. Safe to call repeatedly. */
export function trackJob(jobId: string): void {
  tracked.set((s) =>
    s.ids.includes(jobId)
      ? {}
      : { ids: [...s.ids, jobId], dismissed: s.dismissed.filter((d) => d !== jobId) },
  );
}

/** Forget every tracked job (the library they belonged to is gone). */
export function resetTrackedJobs(): void {
  tracked.set({ ids: [], dismissed: [] });
}

export function dismissJob(jobId: string): void {
  tracked.set((s) => ({ dismissed: [...s.dismissed, jobId] }));
}

export interface JobView {
  job: Job;
  /** A short human label, e.g. "Embedding Sources of the Wind". */
  label: string;
  /** 0..1, or null when the total is unknown. */
  fraction: number | null;
  active: boolean;
}

/** A plain label for what a job is doing, by its kind and the database it works on. */
export function jobLabel(kind: string, title: string): string {
  switch (kind) {
    case 'create':
      return `Embedding ${title}`;
    case 'add':
      return `Adding sources to ${title}`;
    case 'embed_changes':
      return `Updating ${title} for changed sources`;
    case 'theme_vocabulary':
      return `Preparing the theme words of ${title}`;
    case 'export_project':
      return `Exporting “${title}”`;
    case 'import_project':
      return `Importing “${title}”`;
    default:
      return `Working on ${title}`;
  }
}

export function isActive(job: Job): boolean {
  return !TERMINAL_JOB_STATUSES.includes(job.status);
}

export function jobFraction(job: Job): number | null {
  const { completed, total } = job.progress;
  if (job.status === 'completed') return 1;
  return total > 0 ? Math.min(1, completed / total) : null;
}

/** Jobs the app knows about: tracked ones plus the latest job of every database. Polls while anything runs. */
export function useJobs(): { jobs: JobView[]; active: JobView[] } {
  const api = useApi();
  const qc = useQueryClient();
  const ids = tracked.use((s) => s.ids);
  const dismissed = tracked.use((s) => s.dismissed);
  const dbs = useDatabases();
  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: qk.jobs.detail(id),
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const { job } = unwrap(await api.getJob(id, { signal }));
        if (!isActive(job)) void qc.invalidateQueries({ queryKey: qk.databases.all });
        return job;
      },
      refetchInterval: (q: { state: { data?: Job } }) =>
        q.state.data && !isActive(q.state.data) ? false : 800,
    })),
  });
  const dbJobsActive = (dbs.data ?? []).some((d) => d.latest_job && isActive(d.latest_job));
  // Database jobs started elsewhere are only visible through the list: keep it fresh while one runs.
  useEffect(() => {
    if (!dbJobsActive) return undefined;
    const t = window.setInterval(
      () => void qc.invalidateQueries({ queryKey: qk.databases.all }),
      2000,
    );
    return () => window.clearInterval(t);
  }, [dbJobsActive, qc]);
  return useMemo(() => {
    const byId = new Map<string, JobView>();
    const titles = new Map((dbs.data ?? []).map((d) => [d.id, d.title]));
    const view = (job: Job): JobView => {
      const title = job.progress.subject ?? titles.get(job.db_id) ?? 'database';
      return {
        job,
        label: jobLabel(job.kind, title),
        fraction: jobFraction(job),
        active: isActive(job),
      };
    };
    for (const d of dbs.data ?? [])
      if (d.latest_job && isActive(d.latest_job)) byId.set(d.latest_job.id, view(d.latest_job));
    for (const r of results) if (r.data) byId.set(r.data.id, view(r.data));
    const jobs = [...byId.values()].filter((j) => !dismissed.includes(j.job.id));
    return { jobs, active: jobs.filter((j) => j.active) };
  }, [dbs.data, dismissed, results.map((r) => r.dataUpdatedAt).join(',')]);
}

const seenActive = new Set<string>();
const announced = new Set<string>();

export interface FinishedToast {
  title: string;
  description?: string;
  tone: 'success' | 'danger' | 'warning';
  action?: { label: string; onClick: () => unknown };
}

/** Pure: the toast a job that has just finished deserves, or null when it was not one the user watched run. */
export function finishedToast(view: JobView): FinishedToast | null {
  const { job, label } = view;
  const result = (job as { result?: Record<string, unknown> | null }).result ?? null;
  switch (job.status) {
    case 'completed':
      if (job.kind === 'import_project' && result) {
        const r = result as unknown as ImportResult;
        return {
          ...importSummary(r),
          tone: 'success',
          action: r.project_id
            ? { label: 'Open project', onClick: () => navigate(projectRoute(r.project_id)) }
            : undefined,
        };
      }
      if (job.kind === 'export_project' && result) {
        const path = typeof result['path'] === 'string' ? result['path'] : null;
        const warnings = Array.isArray(result['warnings']) ? (result['warnings'] as string[]) : [];
        return {
          title: `${label}: done`,
          description: [path, ...warnings].filter(Boolean).join(' '),
          tone: 'success',
          action:
            path && typeof window !== 'undefined' && window.speculate
              ? { label: 'Show in folder', onClick: () => window.speculate?.showInFolder(path) }
              : undefined,
        };
      }
      return { title: `${label}: done`, tone: 'success' };
    case 'failed':
      return { title: `${label}: failed`, description: job.error?.message, tone: 'danger' };
    case 'cancelled':
      return { title: `${label}: cancelled`, tone: 'warning' };
    case 'interrupted':
      return {
        title: `${label}: interrupted`,
        description: job.error?.message ?? 'The engine stopped before it finished.',
        tone: 'warning',
      };
    default:
      return null;
  }
}

/** Mount once (the shell does): says so with a toast when a job the user saw running finishes. */
export function useJobToasts(): void {
  const { jobs } = useJobs();
  useEffect(() => {
    for (const v of jobs) {
      if (v.active) {
        seenActive.add(v.job.id);
        continue;
      }
      if (!seenActive.has(v.job.id) || announced.has(v.job.id)) continue;
      announced.add(v.job.id);
      const t = finishedToast(v);
      if (t) toast(t);
    }
  }, [jobs]);
}

/** For tests. */
export function resetJobToasts(): void {
  seenActive.clear();
  announced.clear();
}
