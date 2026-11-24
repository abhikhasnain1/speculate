import { useCallback, useMemo, useState } from 'react';
import { Badge, Button, ConfirmDialog, EmptyState, LibraryView, toast } from '../../ui';
import type {
  Command,
  HeaderFilterChip,
  HeaderSpec,
  IconName,
  LibraryItem,
  MenuAction,
} from '../../ui';
import { useTrash } from '../../api/queries';
import type { TrashItem, TrashKind } from '../../api/types';
import { ApiError } from '../../api/client';
import {
  InspectorSection,
  KeyValue,
  MultiInspector,
  errorText,
  listState,
  useBusyGuard,
  useTrashActions,
} from '../library/common';
import { matchesQuery, sortBy, useListControls, useSessionState } from '../library/controls';
import { plural, relativeTime } from '../library/format';
import { ScreenFrame } from '../library/shell-adapter';
import { describeBlockers, describeKept, useEmptyTrash, usePurgeTrash } from './api';

interface TrashRow extends LibraryItem {
  entry: TrashItem;
}

export const KIND_LABEL: Record<TrashKind, string> = {
  source: 'Source text',
  collection: 'Collection',
  db: 'Database',
  group: 'Paragraph group',
  text: 'Text',
  variant: 'Variant',
  zine: 'Zine',
  project: 'Project',
};
const KIND_ICON: Record<TrashKind, IconName> = {
  source: 'file',
  collection: 'collections',
  db: 'databases',
  group: 'layers',
  text: 'texts',
  variant: 'texts',
  zine: 'zines',
  project: 'projects',
};

export function TrashScreen() {
  const trash = useTrash();
  const trashActions = useTrashActions();
  const purge = usePurgeTrash();
  const empty = useEmptyTrash();
  const ctl = useListControls('trash', 'deleted', 'desc');
  const [kinds, setKinds] = useSessionState<readonly TrashKind[]>('trash.kinds', []);
  const [forever, setForever] = useState<readonly TrashItem[]>([]);
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  // Restore, delete forever and empty trash share one guard: a second click or key press while one runs is ignored.
  const { busy, run } = useBusyGuard();

  const all = useMemo(() => trash.data ?? [], [trash.data]);
  const present = useMemo(() => [...new Set(all.map((t) => t.kind))], [all]);
  const visible = useMemo(() => {
    const rows = all.filter(
      (t) =>
        matchesQuery(ctl.q, t.name, KIND_LABEL[t.kind]) &&
        (kinds.length === 0 || kinds.includes(t.kind)),
    );
    const key = {
      deleted: (t: TrashItem) => t.deleted_at,
      name: (t: TrashItem) => t.name,
      kind: (t: TrashItem) => KIND_LABEL[t.kind],
    }[ctl.sort] as (t: TrashItem) => string | number;
    return sortBy(rows, key ?? ((t: TrashItem) => t.deleted_at), ctl.dir);
  }, [all, ctl.q, ctl.sort, ctl.dir, kinds]);

  // One request for the whole selection; failures are named, with a Retry for just those.
  const doRestore = useCallback(
    (list: readonly TrashItem[]) =>
      run(async () => {
        await trashActions.restoreItems(
          list.map((t) => ({ kind: t.kind, id: t.id, title: t.name })),
          true,
        );
      }),
    [trashActions, run],
  );

  const items = useMemo<TrashRow[]>(
    () =>
      visible.map((t) => ({
        id: `${t.kind}:${t.id}`,
        entry: t,
        title: t.name || '(untitled)',
        leading: KIND_ICON[t.kind],
        meta: <span>Deleted {relativeTime(t.deleted_at)}</span>,
        badges: <Badge>{KIND_LABEL[t.kind]}</Badge>,
        primaryAction: {
          label: 'Restore',
          icon: 'undo',
          onClick: () => void doRestore([t]),
          disabledReason: busy ? 'Working…' : undefined,
        },
      })),
    [visible, doRestore, busy],
  );

  const getActions = useCallback(
    (): readonly MenuAction[] => [
      { id: 'restore', label: 'Restore', icon: 'undo', shortcut: 'Enter' },
      { id: 'delete', label: 'Delete forever', icon: 'trash', shortcut: 'Del', danger: true },
    ],
    [],
  );
  const onAction = (id: string, group: readonly TrashRow[]) => {
    const list = group.map((g) => g.entry);
    if (id === 'restore') void doRestore(list);
    else if (id === 'delete' && !busy) setForever(list);
  };

  const runForever = () =>
    run(async () => {
      let gone = 0;
      let blocked = '';
      for (const t of forever) {
        try {
          await purge.mutateAsync({ kind: t.kind, id: t.id });
          gone += 1;
        } catch (e) {
          const by =
            e instanceof ApiError && e.code === 'trash_item_in_use'
              ? describeBlockers(
                  (e.details as { blockers?: Parameters<typeof describeBlockers>[0] })?.blockers,
                )
              : '';
          blocked =
            e instanceof ApiError && e.code === 'trash_item_in_use'
              ? `“${t.name}” is still used by ${by || 'other items'}. Remove or delete those first.`
              : (e as Error).message;
        }
      }
      if (gone) toast({ title: `Deleted ${plural(gone, 'item')} forever`, tone: 'success' });
      if (blocked) toast({ title: 'Some items were kept', description: blocked, tone: 'warning' });
      setForever([]);
    });
  const runEmpty = () =>
    run(async () => {
      try {
        const r = await empty.mutateAsync();
        toast({
          title: `Deleted ${plural(r.purged.length, 'item')} forever`,
          description: r.skipped.length
            ? `${plural(r.skipped.length, 'item')} kept because other items depend on them: ${describeKept(r.skipped)}.`
            : undefined,
          tone: 'success',
        });
      } catch (e) {
        toast({
          title: 'Could not empty the trash',
          description: (e as Error).message,
          tone: 'danger',
        });
      }
    });

  const filters: HeaderFilterChip[] = present.map((k) => ({
    id: k,
    label: KIND_LABEL[k],
    active: kinds.includes(k),
    count: all.filter((t) => t.kind === k).length,
    onToggle: () => setKinds((cur) => (cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k])),
  }));

  const spec: HeaderSpec = {
    title: 'Trash',
    subtitle: trash.isPending
      ? 'Loading…'
      : all.length
        ? `${plural(all.length, 'item')}. Restore anything, or delete it forever.`
        : 'Deleted items wait here until you restore or empty them.',
    search: { value: ctl.q, onChange: ctl.setQ, placeholder: 'Search trash' },
    filters,
    sort: {
      value: ctl.sort,
      direction: ctl.dir,
      options: [
        { value: 'deleted', label: 'Date deleted' },
        { value: 'name', label: 'Name' },
        { value: 'kind', label: 'Kind' },
      ],
      onChange: ctl.setSort,
    },
    primary: {
      label: 'Empty trash',
      icon: 'trash',
      onClick: () => !busy && setConfirmEmpty(true),
      disabledReason:
        all.length === 0 ? 'The trash is already empty' : busy ? 'Working…' : undefined,
    },
  };

  const commands: Command[] = [
    {
      id: 'trash.empty',
      title: 'Empty trash…',
      section: 'Library',
      icon: 'trash',
      when: () => all.length > 0,
      run: () => {
        if (!busy) setConfirmEmpty(true);
      },
    },
  ];
  return (
    <ScreenFrame header={spec} commands={commands}>
      <div className="lib-screen" data-testid="screen-trash">
        <LibraryView<TrashRow>
          label="Trash"
          items={items}
          state={listState(trash)}
          errorMessage={errorText(trash)}
          onRetry={() => void trash.refetch()}
          splitId="trash"
          stateKey="trash"
          inspectorLabel="Item details"
          inspectorCollapsed={ctl.collapsed}
          onInspectorCollapsedChange={ctl.setCollapsed}
          getActions={getActions}
          onAction={onAction}
          onOpen={(i) => void doRestore([i.entry])}
          empty={
            all.length === 0 ? (
              <EmptyState
                illustration="tray"
                title="The trash is empty"
                description="When you delete something it waits here, so you can always bring it back."
              />
            ) : (
              <EmptyState
                illustration="search"
                title="Nothing matches"
                description="No trashed item fits the current search and filters."
                actions={
                  <Button
                    onClick={() => {
                      ctl.setQ('');
                      setKinds([]);
                    }}
                  >
                    Clear filters
                  </Button>
                }
              />
            )
          }
          renderInspector={(sel) =>
            sel.length === 0 ? (
              <EmptyState
                compact
                illustration="tray"
                title="Select an item"
                description="Restore it or delete it forever."
              />
            ) : sel.length > 1 ? (
              <MultiInspector
                noun="item"
                items={sel.map((s) => ({ id: s.id, title: s.title }))}
                actions={
                  <Button
                    variant="primary"
                    icon="undo"
                    loading={busy}
                    onClick={() => void doRestore(sel.map((s) => s.entry))}
                  >
                    Restore
                  </Button>
                }
                deleteLabel="Delete forever"
                deleteBusy={busy}
                onDelete={() => setForever(sel.map((s) => s.entry))}
              />
            ) : (
              <div className="lib-insp" data-testid="inspector-trash">
                <div>
                  <h2 className="lib-insp__title t-title">{sel[0]!.entry.name}</h2>
                  <p className="lib-insp__sub">{KIND_LABEL[sel[0]!.entry.kind]}</p>
                </div>
                <InspectorSection title="Details">
                  <dl style={{ margin: 0 }}>
                    <KeyValue label="Deleted">{relativeTime(sel[0]!.entry.deleted_at)}</KeyValue>
                  </dl>
                  <p className="t-meta">
                    Restoring puts it back where it was. Deleting forever removes it for good.
                    Original files on disk are never touched.
                  </p>
                </InspectorSection>
                <div className="lib-insp__actions">
                  <Button
                    variant="primary"
                    icon="undo"
                    loading={busy}
                    onClick={() => void doRestore([sel[0]!.entry])}
                  >
                    Restore
                  </Button>
                  <Button
                    variant="danger"
                    icon="trash"
                    loading={busy}
                    onClick={() => setForever([sel[0]!.entry])}
                  >
                    Delete forever
                  </Button>
                </div>
              </div>
            )
          }
        />
        <ConfirmDialog
          open={forever.length > 0}
          onOpenChange={(o) => !o && setForever([])}
          title={
            forever.length === 1
              ? `Delete “${forever[0]!.name}” forever?`
              : `Delete ${plural(forever.length, 'item')} forever?`
          }
          description="This cannot be undone. Original files on disk are never touched."
          confirmLabel="Delete forever"
          danger
          onConfirm={() => void runForever()}
        />
        <ConfirmDialog
          open={confirmEmpty}
          onOpenChange={setConfirmEmpty}
          title={`Empty the trash (${plural(all.length, 'item')})?`}
          description="Everything in the trash is deleted forever. Items that other items still depend on, such as a group a variant was made from, are kept, and the result names them. This cannot be undone."
          confirmLabel="Empty trash"
          danger
          onConfirm={() => void runEmpty()}
        />
      </div>
    </ScreenFrame>
  );
}
