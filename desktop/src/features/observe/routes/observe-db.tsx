import '../observe.css';
import { useMemo } from 'react';
import type { QuerySpec } from '../../../api/types';
import { useRoute } from '../../../app/router';
import { ObserveWorkspace } from '../components/ObserveWorkspace';
import { parseAny, validate } from '../lib/query';

/** The query a `?query=` value stands for: a JSON spec, or free text read like the query bar does; null when neither. */
export function specFromRouteValue(raw: string): QuerySpec | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    const a = parseAny(raw);
    return a.ok && a.spec ? a.spec : null;
  }
  // A number, a bare string or a spec the engine would refuse is not a query.
  if (!json || typeof json !== 'object') return null;
  try {
    return validate(json as QuerySpec) === '' ? (json as QuerySpec) : null;
  } catch {
    return null;
  }
}

/** Observe, one database: `?group=<id>` opens a saved group, `?query=<json spec>` runs a query, `?mode=compare` compares. */
export default function ObserveDbRoute({ params }: { params: Record<string, string> }) {
  const { query } = useRoute();
  const raw = query.get('query');
  const spec = useMemo(() => (raw ? specFromRouteValue(raw) : null), [raw]);
  return (
    <ObserveWorkspace
      dbId={params.dbId}
      groupId={query.get('group') ?? undefined}
      initialSpec={spec ?? undefined}
      badQuery={Boolean(raw) && !spec}
      mode={query.get('mode') === 'compare' ? 'compare' : 'explore'}
      from={query.get('from') ?? undefined}
    />
  );
}
