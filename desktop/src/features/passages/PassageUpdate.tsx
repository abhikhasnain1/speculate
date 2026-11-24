import { useState } from 'react';
import { Button, toast } from '../../ui';
import { usePassageChanges, useRefreshPassages } from '../../api/queries';
import type { Database, PassageChange } from '../../api/types';
import { plural } from '../library/format';
import { trackJob } from '../library/shell-adapter';
import './passages.css';

/** One line about what updating would do to a source's passages in a database. */
export function changeSentence(c: PassageChange): string {
  if (c.error) return `${c.title}: ${c.error.message}`;
  const parts = [];
  if (c.removed > 0) parts.push(`${plural(c.removed, 'passage')} go`);
  if (c.added > 0) parts.push(`${plural(c.added, 'new passage')} to embed`);
  if (parts.length === 0) parts.push('the passages are the same');
  return `${c.title}: ${parts.join(', ')}; ${c.kept.toLocaleString('en-US')} stay as they are.`;
}

/**
 * In a database's details: its source texts now leave out different text than its passages were made with. Updating
 * re-embeds only the passages whose text changed; the rest keep their vectors.
 */
export function PassageUpdate({ database }: { database: Database }) {
  const changes = usePassageChanges(database.id, (database.passages_out_of_date ?? 0) > 0);
  const refresh = useRefreshPassages();
  const [error, setError] = useState<string | null>(null);
  const sources = changes.data?.sources ?? [];
  const blocked = sources.find((c) => c.blocked_by_groups.length > 0 || c.error);
  const busy = refresh.isPending;
  const update = async () => {
    setError(null);
    try {
      const out = await refresh.mutateAsync({ id: database.id });
      trackJob(out.job.id);
      toast({
        title: 'Updating passages',
        description: 'Only the passages that changed are embedded again.',
        tone: 'success',
      });
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="lib-banner psg-update" data-testid="db-passages-changed">
      <p>
        {plural(database.passages_out_of_date ?? 0, 'source text')}{' '}
        {(database.passages_out_of_date ?? 0) === 1 ? 'now leaves' : 'now leave'} out different text
        than this database was made with.
      </p>
      {changes.isPending ? <p className="t-meta">Comparing the passages…</p> : null}
      {sources.length > 0 ? (
        <ul className="psg-update__list">
          {sources.map((c) => (
            <li key={c.source_id} data-blocked={c.blocked_by_groups.length > 0 || Boolean(c.error)}>
              {changeSentence(c)}
              {c.blocked_by_groups.length > 0
                ? ` Saved groups use some of them: ${c.blocked_by_groups.join(', ')}.`
                : ''}
            </li>
          ))}
        </ul>
      ) : null}
      {error ? (
        <p className="psg-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="lib-bar">
        <Button
          size="sm"
          variant="primary"
          loading={busy}
          disabledReason={
            changes.isPending
              ? 'Still comparing'
              : blocked
                ? 'Some passages are used by saved groups. Delete those groups first.'
                : undefined
          }
          onClick={() => void update()}
        >
          Update passages
        </Button>
      </div>
    </div>
  );
}
