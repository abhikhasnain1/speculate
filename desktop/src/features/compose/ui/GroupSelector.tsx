import { friendlyQuery } from '../../observe/lib/format';
import { useMemo, useState } from 'react';
import { Button, Dialog, Icon, Popover, SearchField } from '../../../ui';
import type { Group } from '../deps';
import { navigate } from '../../../app/router';

export interface GroupSelectorProps {
  groups: readonly Group[];
  loading: boolean;
  current: Group | undefined;
  /** The variant is bound to the group for good. */
  bound: boolean;
  variantName: string;
  onChoose: (groupId: string) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** The group chip with its lock, and a popover explaining binding. */
export function GroupSelector({
  groups,
  loading,
  current,
  bound,
  variantName,
  onChoose,
  open,
  onOpenChange,
}: GroupSelectorProps) {
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return needle
      ? groups.filter(
          (g) =>
            g.name.toLowerCase().includes(needle) || g.query_text.toLowerCase().includes(needle),
        )
      : groups;
  }, [groups, q]);
  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      label="Paragraph group"
      className="cmp-groups"
      trigger={
        <Button variant="secondary" className="cmp-groupbtn">
          <span className="cmp-groupbtn__in">
            <Icon name={bound ? 'pin' : 'layers'} size={18} />
            <span className="cmp-groupbtn__name">{current ? current.name : 'Choose group'}</span>
            {bound ? <span className="cmp-groupbtn__lock">locked</span> : null}
          </span>
        </Button>
      }
    >
      <div className="cmp-groups__body">
        <p className="cmp-groups__explain">
          {bound ? (
            <>
              <strong>{variantName}</strong> is bound to this group for good. Picking another group
              creates a new variant.
            </>
          ) : (
            <>
              The first word you swap binds <strong>{variantName}</strong> to its group for good, so
              every change can be traced to one set of passages.
            </>
          )}{' '}
          <button
            type="button"
            className="cmp-link"
            onClick={() => navigate(current ? `/observe/${current.db_id}` : '/observe')}
          >
            Open in Observe
          </button>
        </p>
        <SearchField value={q} onValueChange={setQ} placeholder="Search groups" />
        <ul className="cmp-groups__list" aria-label="Paragraph groups">
          {loading ? <li className="cmp-card__note">Loading groups…</li> : null}
          {!loading && shown.length === 0 ? (
            <li className="cmp-card__note">
              {groups.length === 0
                ? 'No paragraph groups yet. Save one from a query in Observe.'
                : 'No group matches.'}
            </li>
          ) : null}
          {shown.map((g) => (
            <li key={g.id}>
              <button
                type="button"
                className="cmp-groups__item"
                aria-pressed={current?.id === g.id}
                onClick={() => {
                  onChoose(g.id);
                  onOpenChange(false);
                }}
              >
                <span className="cmp-groups__name">{g.name}</span>
                <span className="cmp-groups__meta">
                  {friendlyQuery(g.query_text)} · {g.member_count - g.excluded_count} passages
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Popover>
  );
}

export interface ConflictDialogProps {
  open: boolean;
  variantName: string;
  boundName: string;
  wantedName: string;
  onCancel: () => void;
  onCreate: () => void;
  onCloseAutoFocus?: (e: Event) => void;
}

/** A bound variant can't take another group: offer a new variant that starts with that group. */
export function ConflictDialog({
  open,
  variantName,
  boundName,
  wantedName,
  onCancel,
  onCreate,
  onCloseAutoFocus,
}: ConflictDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) onCancel();
      }}
      title="This variant is bound to another group"
      description={
        <>
          “{variantName}” takes its words only from “{boundName}”. You can keep going with that
          group, or create a variant that starts with “{wantedName}”.
        </>
      }
      size="sm"
      onCloseAutoFocus={onCloseAutoFocus}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Keep “{boundName}”
          </Button>
          <Button variant="accent" onClick={onCreate} data-autofocus>
            Create variant with this group
          </Button>
        </>
      }
    />
  );
}
