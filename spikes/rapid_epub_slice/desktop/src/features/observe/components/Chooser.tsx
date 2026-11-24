import { useEffect, useMemo, useState } from 'react';
import { useDatabases, useGroups } from '../../../api/queries';
import type { Database } from '../../../api/types';
import { navigate } from '../../../app/router';
import { Button, EmptyState, LibraryView, StatusBadge, toast, type LibraryItem } from '../../../ui';
import { ScreenFrame } from '../adapter';
import { embeddingPercent, openBlocker, readiness } from '../lib/dbStatus';
import { plural } from '../lib/format';
import { useObserveStore } from '../store';
import { buildOptions, optionLabels } from '../../embed/options';

type Row = LibraryItem & { target: string; blocker: string };

/** A quiet status for a database that cannot be explored as it is; a ready one carries no badge. */
function DbBadge({ d }: { d: Database }) {
  const s = readiness(d);
  if (s === 'embedding')
    return <StatusBadge tone="info" busy label={`Embedding ${embeddingPercent(d)}%`} />;
  if (s === 'failed') return <StatusBadge tone="danger" label="Failed" />;
  if (s === 'empty') return <StatusBadge tone="neutral" label="Empty" />;
  if (s === 'out_of_date') return <StatusBadge tone="warning" label="Out of date" />;
  return null;
}

const RECENT_GROUPS = 3;

/** Entry state: choose an embedding database to explore. Saved groups have their own space; the newest are linked. */
export function Chooser() {
  const dbs = useDatabases();
  const groups = useGroups();
  const [q, setQ] = useState('');
  // Being here is where Observe was left: coming back to Observe lands on the chooser again.
  useEffect(() => useObserveStore.getState().rememberRoute(''), []);

  const items: Row[] = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const rows: Row[] = [];
    for (const d of dbs.data ?? []) {
      const chunking =
        d.chunking.mode === 'paragraph' ? 'Paragraphs' : `${d.chunking.size}-sentence chunks`;
      const hay =
        `${d.title} ${d.model} ${d.tags.join(' ')} ${d.source_titles.join(' ')}`.toLowerCase();
      if (needle && !hay.includes(needle)) continue;
      const target = `/observe/${d.id}`;
      rows.push({
        id: `db:${d.id}`,
        title: d.title,
        subtitle: `${d.model} \u00b7 ${chunking}${optionLabels(buildOptions(d))
          .map((l) => ` \u00b7 ${l}`)
          .join(
            '',
          )} \u00b7 ${plural(d.chunk_count, 'passage')}${d.source_titles.length ? ` \u00b7 ${d.source_titles.slice(0, 3).join(', ')}${d.source_titles.length > 3 ? ' \u2026' : ''}` : ''}`,
        leading: 'databases',
        target,
        blocker: openBlocker(d),
        badges: <DbBadge d={d} />,
        primaryAction: {
          label: 'Open',
          onClick: () => navigate(target),
          disabledReason: openBlocker(d) || undefined,
        },
      });
    }
    return rows;
  }, [dbs.data, q]);

  const loading = dbs.isLoading;
  const none = !loading && (dbs.data?.length ?? 0) === 0;
  // The newest saved groups, as a short way back in; the full list lives in the Groups space.
  const recentGroups = useMemo(
    () =>
      [...(groups.data ?? [])]
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, RECENT_GROUPS),
    [groups.data],
  );

  const header = {
    title: 'Observe',
    subtitle: 'Choose an embedding database to query',
    search: { value: q, onChange: setQ, placeholder: 'Search databases' },
    primary: {
      label: 'Compare',
      icon: 'swap' as const,
      onClick: () => navigate('/observe?mode=compare'),
    },
  };

  return (
    <ScreenFrame header={header} plain>
      {recentGroups.length > 0 ? (
        <p className="obs-chooser__groups" data-testid="recent-groups">
          <span className="t-meta">Recent groups</span>
          {recentGroups.map((g) => (
            <a key={g.id} className="lib-link" href={`#/observe/${g.db_id}?group=${g.id}`}>
              {g.name}
            </a>
          ))}
          <a className="lib-link" href="#/groups">
            All groups →
          </a>
        </p>
      ) : groups.isSuccess ? (
        <p className="obs-chooser__groups">
          <span className="t-meta">Groups you save from a query appear in</span>
          <a className="lib-link" href="#/groups">
            Groups →
          </a>
        </p>
      ) : null}
      <LibraryView<Row>
        items={items}
        label="Databases"
        openOnClick
        state={loading ? 'loading' : dbs.isError ? 'error' : 'ready'}
        errorMessage="The databases could not be loaded."
        onRetry={() => void dbs.refetch()}
        onOpen={(r) => {
          // Enter and double-click must not get round the disabled Open button.
          if (r.blocker) toast({ title: r.blocker, tone: 'info' });
          else navigate(r.target);
        }}
        empty={
          none ? (
            <EmptyState
              illustration="orbit"
              title="No embedding databases yet."
              description="Embed some source texts first, then come back to explore them."
              actions={
                <Button variant="primary" onClick={() => navigate('/databases')}>
                  Embed source texts
                </Button>
              }
            />
          ) : (
            <EmptyState compact illustration="search" title={`Nothing matches \u201c${q}\u201d.`} />
          )
        }
      />
    </ScreenFrame>
  );
}
