// Bulk actions (move to Trash, restore, add to a project) are one engine request with a result per item. These helpers
// turn that into honest toasts: "36 added, 48 failed" with a Retry that acts only on the failed ones.
import type { ApiResult } from '../../api/client';
import type { BulkItemResult, BulkOut } from '../../api/types';
import { toast } from '../../ui';

export interface BulkTally {
  /** Items now in the wanted state, including those that already were. */
  done: number;
  /** Items that were already in the wanted state before the request. */
  already: number;
  failed: BulkItemResult[];
}

/** The per-item results of a bulk call. When the whole request failed, every requested item failed with its error. */
export function bulkResults(
  res: ApiResult<BulkOut>,
  requested: readonly { kind: string; id: string }[],
): BulkItemResult[] {
  if (res.ok) return res.data.results;
  const error = { code: res.error.code, message: res.error.message };
  return requested.map((r) => ({ kind: r.kind, id: r.id, ok: false, already: false, error }));
}

export function tally(results: readonly BulkItemResult[]): BulkTally {
  return {
    done: results.filter((r) => r.ok).length,
    already: results.filter((r) => r.ok && r.already).length,
    failed: results.filter((r) => !r.ok),
  };
}

/**
 * Says what failed: "36 added, 48 failed" when some worked, "Could not add 48" when none did. `retry` is given only the
 * failed results. Does nothing when nothing failed.
 */
export function reportBulkFailures(opts: {
  tally: BulkTally;
  /** Past tense: "added", "moved to Trash", "restored". */
  past: string;
  /** Infinitive for the all-failed case: "add", "move to Trash", "restore". */
  verb: string;
  /** Where to, for the all-failed case: "to “Salt”". */
  where?: string;
  retry: (failed: BulkItemResult[]) => unknown;
}): void {
  const { tally: t } = opts;
  if (t.failed.length === 0) return;
  const reasons = [...new Set(t.failed.map((f) => f.error?.message).filter(Boolean))];
  toast({
    tone: t.done === 0 ? 'danger' : 'warning',
    title:
      t.done === 0
        ? `Could not ${opts.verb} ${t.failed.length}${opts.where ? ` ${opts.where}` : ''}`
        : `${t.done} ${opts.past}, ${t.failed.length} failed`,
    description: reasons.slice(0, 2).join(' '),
    action: { label: 'Retry', onClick: () => opts.retry(t.failed) },
  });
}
