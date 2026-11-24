import { HISTORY_SHEET_W } from './sheetWidths';
import { friendlyQuery } from '../../observe/lib/format';
import { useMemo } from 'react';
import { Badge, Button, Sheet } from '../../../ui';
import type { Change, Group } from '../deps';
import { POS_LABEL } from '../api';

export interface HistorySheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  group: Group | undefined;
  bound: boolean;
  databaseTitle: string;
  changes: readonly Change[];
  authors: readonly string[];
  onPick: (c: Change) => void;
  onRevertAll: () => void;
  canRevert: boolean;
}

const SESSION_GAP_MS = 30 * 60 * 1000;

interface Session {
  key: string;
  start: string;
  rows: Change[];
}

/** Changes grouped into working sessions (a pause of half an hour starts a new one), newest first. */
export function groupSessions(changes: readonly Change[]): Session[] {
  const out: Session[] = [];
  let last = 0;
  for (const c of changes) {
    const t = Date.parse(c.created_at);
    const cur = out[out.length - 1];
    if (!cur || t - last > SESSION_GAP_MS) out.push({ key: c.id, start: c.created_at, rows: [c] });
    else cur.rows.push(c);
    last = t;
  }
  return out.reverse().map((s) => ({ ...s, rows: [...s.rows].reverse() }));
}

function label(c: Change): { head: string; tail?: string } {
  switch (c.kind) {
    case 'page_break':
      return { head: 'Page break' };
    case 'format':
      return { head: 'Formatting' };
    case 'revert_all':
      return { head: 'Reverted the whole text' };
    case 'pos_override':
      return {
        head: c.after
          ? `Treat as ${POS_LABEL[c.after] ?? c.after}`
          : 'Cleared a part-of-speech override',
      };
    case 'redo':
      return { head: 'Redo', tail: c.after ? `${c.before} → ${c.after}` : undefined };
    case 'undo':
      return { head: 'Undo', tail: c.after ? `${c.before} → ${c.after}` : undefined };
    default:
      return { head: c.before || '(nothing)', tail: c.after || '(nothing)' };
  }
}

function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** The variant's bound group and its change log, with Revert whole text. */
export function HistorySheet({
  open,
  onOpenChange,
  group,
  bound,
  databaseTitle,
  changes,
  authors,
  onPick,
  onRevertAll,
  canRevert,
}: HistorySheetProps) {
  const sessions = useMemo(() => groupSessions(changes), [changes]);
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="History"
      modal={false}
      width={HISTORY_SHEET_W}
      className="cmp-history"
      footer={
        <Button
          variant="secondary"
          icon="undo"
          onClick={onRevertAll}
          disabledReason={canRevert ? undefined : 'This variant already matches the original'}
        >
          Revert whole text
        </Button>
      }
    >
      <div className="cmp-history__body">
        {group ? (
          <section className="cmp-history__group" aria-label="Paragraph group">
            <p className="cmp-history__name">
              {group.name}
              <span className="cmp-history__bound">
                {bound ? ' · bound to this variant' : ' · not bound yet'}
              </span>
            </p>
            {group.description ? <p className="cmp-card__note">{group.description}</p> : null}
            <div className="cmp-history__pills">
              <Badge>Query: {friendlyQuery(group.query_text)}</Badge>
              <Badge>Model: {group.model}</Badge>
              {databaseTitle ? <Badge>{databaseTitle}</Badge> : null}
            </div>
          </section>
        ) : (
          <p className="cmp-card__note">
            No paragraph group yet. Choose one to start swapping words.
          </p>
        )}
        <h3 className="cmp-history__cap">
          Change log · {changes.length} {changes.length === 1 ? 'change' : 'changes'}
        </h3>
        {changes.length === 0 ? (
          <p className="cmp-card__note">Nothing has changed yet. Click a word to swap it.</p>
        ) : null}
        {sessions.map((s) => (
          <section
            key={s.key}
            className="cmp-history__session"
            aria-label={`Session ${when(s.start)}`}
          >
            <h4 className="cmp-history__when">{when(s.start)}</h4>
            <ul className="cmp-history__list">
              {s.rows.map((c) => {
                const l = label(c);
                const hasSource = c.chunk_id !== null;
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      className="cmp-history__row"
                      data-undone={c.undone || undefined}
                      onClick={() => onPick(c)}
                      disabled={!hasSource}
                      aria-label={
                        l.tail ? `${c.kind}: ${l.head} to ${l.tail}` : `${c.kind}: ${l.head}`
                      }
                    >
                      <span className="cmp-history__change">
                        <span className="cmp-history__before">{l.head}</span>
                        {l.tail ? (
                          <>
                            <span aria-hidden="true"> → </span>
                            <strong>{l.tail}</strong>
                          </>
                        ) : null}
                        {c.pos && c.kind !== 'pos_override' ? (
                          <span className="cmp-history__pos">{POS_LABEL[c.pos] ?? c.pos}</span>
                        ) : null}
                      </span>
                      <span className="cmp-history__meta">
                        {c.undone ? 'undone · ' : ''}
                        {hasSource
                          ? `rank ${c.rank ?? '–'} · score ${c.score === null ? '–' : c.score.toFixed(4)}`
                          : c.kind}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {authors.length ? <p className="cmp-card__note">Text by {authors.join(', ')}</p> : null}
      </div>
    </Sheet>
  );
}
