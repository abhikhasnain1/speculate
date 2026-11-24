import { useMemo, useState } from 'react';
import { Badge, Button, EmptyState, IconButton, Popover, SearchField } from '../../../ui';
import { SESSION_START, useHistoryStore } from '../historyStore';
import { agoText, groupHistory, type HistoryEntry } from '../lib/history';
import { kindLabel } from '../lib/query';
import { plural } from '../lib/format';

const NONE: readonly HistoryEntry[] = [];

export interface HistoryControlsProps {
  dbId: string;
  canBack: boolean;
  canForward: boolean;
  onBack(): void;
  onForward(): void;
  /** One click on a row: put that query back (the explorer restores its fields, options and results). */
  onRestore(entry: HistoryEntry): void;
  open: boolean;
  onOpenChange(open: boolean): void;
}

/** One row: what the query was, in full, where and when it ran. Pin and Remove are buttons beside it. */
function HistoryRow({
  entry,
  onRestore,
  onPin,
  onRemove,
}: {
  entry: HistoryEntry;
  onRestore(): void;
  onPin(): void;
  onRemove(): void;
}) {
  const label = kindLabel(entry.spec.kind);
  return (
    <li className="sp-obs-hist__row" data-testid="history-row" data-kind={entry.spec.kind}>
      <button
        type="button"
        className="sp-obs-hist__main"
        onClick={onRestore}
        aria-label={`${label}: ${entry.display}. ${plural(entry.count, 'passage')}, ${agoText(entry.at)}. Run it again`}
      >
        <span className="sp-obs-hist__top">
          <Badge tone="neutral">{label}</Badge>
          <span className="sp-obs-hist__when">{agoText(entry.at)}</span>
        </span>
        <span className="sp-obs-hist__query" data-testid="history-query">
          {entry.display}
        </span>
        <span className="sp-obs-hist__meta">
          {entry.dbTitle ? `${entry.dbTitle} · ` : ''}
          {plural(entry.count, 'passage')}
        </span>
      </button>
      <span className="sp-obs-hist__tools">
        <IconButton
          icon="pin"
          label={entry.pinned ? 'Unpin this query' : 'Pin this query'}
          size="sm"
          pressed={entry.pinned}
          onClick={onPin}
        />
        <IconButton icon="close" label="Remove from history" size="sm" onClick={onRemove} />
      </span>
    </li>
  );
}

function HistoryGroup({
  title,
  rows,
  onRestore,
}: {
  title: string;
  rows: readonly HistoryEntry[];
  onRestore(e: HistoryEntry): void;
}) {
  const pin = useHistoryStore((s) => s.togglePin);
  const remove = useHistoryStore((s) => s.remove);
  if (rows.length === 0) return null;
  return (
    <section className="sp-obs-hist__group" aria-label={title}>
      <h4 className="sp-obs-hist__heading">{title}</h4>
      <ul className="sp-obs-hist__list">
        {rows.map((e) => (
          <HistoryRow
            key={e.id}
            entry={e}
            onRestore={() => onRestore(e)}
            onPin={() => pin(e.dbId, e.id)}
            onRemove={() => remove(e.dbId, e.id)}
          />
        ))}
      </ul>
    </section>
  );
}

/** Back, Forward and the History list: how to get back to a query without typing it again. */
export function HistoryControls(p: HistoryControlsProps) {
  const entries = useHistoryStore((s) => s.entries[p.dbId]) ?? NONE;
  const [q, setQ] = useState('');
  const groups = useMemo(() => groupHistory(entries, SESSION_START, q), [entries, q]);
  const shown = groups.pinned.length + groups.session.length + groups.earlier.length;
  const restore = (e: HistoryEntry) => {
    p.onOpenChange(false);
    p.onRestore(e);
  };
  return (
    <div className="sp-obs-hist" role="group" aria-label="Query history">
      <IconButton
        icon="arrow-left"
        label="Back to the previous query"
        shortcut="Alt+Left"
        size="md"
        disabled={!p.canBack}
        onClick={p.onBack}
        data-testid="history-back"
      />
      <IconButton
        icon="arrow-right"
        label="Forward to the next query"
        shortcut="Alt+Right"
        size="md"
        disabled={!p.canForward}
        onClick={p.onForward}
        data-testid="history-forward"
      />
      <Popover
        label="Query history"
        side="bottom"
        align="end"
        open={p.open}
        onOpenChange={p.onOpenChange}
        className="sp-obs-hist__popover"
        trigger={
          <Button
            size="sm"
            variant="secondary"
            icon="clock"
            aria-label="History"
            data-testid="history-open"
          >
            History
          </Button>
        }
      >
        <div className="sp-obs-hist__panel" data-testid="history-panel">
          <SearchField
            value={q}
            onValueChange={setQ}
            label="Search your queries"
            placeholder="Search your queries"
            size="sm"
          />
          {entries.length === 0 ? (
            <EmptyState
              compact
              title="No queries yet."
              description="Queries you run in this database are listed here so you can come back to them."
            />
          ) : shown === 0 ? (
            <p className="t-meta" role="status">
              No queries match {'“'}
              {q}
              {'”'}.
            </p>
          ) : (
            <div className="sp-obs-hist__scroll">
              <HistoryGroup title="Pinned" rows={groups.pinned} onRestore={restore} />
              <HistoryGroup title="This session" rows={groups.session} onRestore={restore} />
              <HistoryGroup title="Earlier" rows={groups.earlier} onRestore={restore} />
            </div>
          )}
        </div>
      </Popover>
    </div>
  );
}
