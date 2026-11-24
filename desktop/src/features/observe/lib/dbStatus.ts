import type { Database } from '../../../api/types';

/** Where a database stands, for the chooser and for the guard around the explorer. */
export type DbReadiness = 'ready' | 'out_of_date' | 'embedding' | 'failed' | 'empty';

/** Percent done of the embedding job that is running (0 when unknown). */
export function embeddingPercent(d: Database): number {
  const p = d.latest_job?.progress;
  return p && p.total ? Math.round((p.completed / p.total) * 100) : 0;
}

/**
 * Same reading of the latest embedding job as the Databases space: running or queued is embedding, failed or
 * interrupted is failed. A database with nothing embedded yet is empty whatever its job says.
 */
export function readiness(d: Database): DbReadiness {
  const j = d.latest_job;
  if (j && (j.status === 'running' || j.status === 'queued')) return 'embedding';
  if (d.chunk_count === 0)
    return j && (j.status === 'failed' || j.status === 'interrupted') ? 'failed' : 'empty';
  if (j && (j.status === 'failed' || j.status === 'interrupted')) return 'failed';
  return d.out_of_date ? 'out_of_date' : 'ready';
}

/** Why a database cannot be opened in Observe, or '' when it can. Out of date databases still open. */
export function openBlocker(d: Database): string {
  switch (readiness(d)) {
    case 'embedding':
      return `Still embedding (${embeddingPercent(d)} %). You can open it when it finishes.`;
    case 'failed':
      return d.chunk_count === 0
        ? 'Embedding failed and nothing was embedded. Try again in Databases.'
        : 'Embedding failed part way. Finish it in Databases before exploring.';
    case 'empty':
      return 'Nothing is embedded in this database yet.';
    default:
      return '';
  }
}
