import '../observe.css';
import { useEffect } from 'react';
import { useDatabases, useGroups } from '../../../api/queries';
import { replaceRoute, useRoute } from '../../../app/router';
import { Skeleton } from '../../../ui';
import { Chooser } from '../components/Chooser';
import { ObserveWorkspace } from '../components/ObserveWorkspace';
import { parseObserveRoute } from '../lib/session';
import { useObserveStore } from '../store';

/**
 * Observe, chooser: the databases and saved groups. `?mode=compare` shows the compare grid.
 *
 * Plain `/observe` is also what every way into Observe from another space ends up at, so it returns to where Observe
 * was left (the database, view, query and the rest come back with it). A database or group that is gone falls back to
 * the chooser; the chooser itself is reached with {@link openChooser}, which forgets the place first.
 */
export default function ObserveRoute() {
  const { query } = useRoute();
  const compare = query.get('mode') === 'compare';
  const last = useObserveStore((s) => s.lastRoute);
  const dbs = useDatabases();
  const groups = useGroups();
  const target = !compare && last !== '' ? parseObserveRoute(last) : null;
  const needGroup = Boolean(target?.groupId);
  const waiting = Boolean(target?.dbId) && (dbs.isLoading || (needGroup && groups.isLoading));
  const place =
    target && !waiting
      ? !target.dbId ||
        ((dbs.data ?? []).some((d) => d.id === target.dbId) &&
          (!target.groupId || (groups.data ?? []).some((g) => g.id === target.groupId)))
      : false;

  useEffect(() => {
    if (!dbs.data) return;
    useObserveStore.getState().pruneExplorers(dbs.data.map((d) => d.id));
  }, [dbs.data]);
  useEffect(() => {
    if (!target || waiting) return;
    if (place) replaceRoute(last);
    else useObserveStore.getState().rememberRoute(''); // that database or group is gone
  }, [target, waiting, place, last]);

  if (compare) return <ObserveWorkspace mode="compare" from={query.get('from') ?? undefined} />;
  if (target && (waiting || place)) return <Skeleton />;
  return <Chooser />;
}
