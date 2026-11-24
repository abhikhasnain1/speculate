import { useCallback, useMemo, useState } from 'react';
import type { DragEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Button,
  EmptyState,
  Icon,
  IconButton,
  InlineEdit,
  LibraryView,
  StatusBadge,
  toast,
} from '../../ui';
import type { Command, HeaderSpec, LibraryItem, MenuAction } from '../../ui';
import {
  invalidateEntity,
  useAddToDatabase,
  useCancelJob,
  useDatabases,
  useEmbedChanges,
  usePatchDatabase,
  useRebuildDatabase,
  useSources,
} from '../../api/queries';
import { useApi } from '../../api/provider';
import { useRecordRecent } from '../../shell/api';
import type { Database } from '../../api/types';
import { navigate } from '../../app/router';
import { EmbedHost, chunkingLabel, openEmbed } from '../embed';
import { buildOptions, optionBadge, optionsSummary } from '../embed/options';
import { RebuildSheet } from './RebuildSheet';
import { PassageUpdate } from '../passages';
import { ImportHost } from '../sources/ImportSheet';
import {
  EditableTags,
  TagChips,
  TagFilter,
  TagManagerHost,
  openTagManager,
  tagsUsedBy,
  useTagFilter,
} from '../tags';
import { ProjectMembership } from '../projects/ProjectMembership';
import {
  InspectorSection,
  KeyValue,
  MultiInspector,
  PromptDialog,
  attempt,
  errorText,
  listState,
  NoMatches,
  projectChip,
  useTrashActions,
} from '../library/common';
import { matchesQuery, sortBy, useListControls } from '../library/controls';
import { focusChip, useFocusParam } from '../library/focus';
import { listSubtitle, plural, relativeTime } from '../library/format';
import { ScreenFrame, trackJob, useActiveProject } from '../library/shell-adapter';
import { moveTo, ordered, setPinned, step } from './order';
import type { OrderChange } from './order';

interface DbItem extends LibraryItem {
  db: Database;
}

export type DbState = 'ready' | 'embedding' | 'out_of_date' | 'failed';
export function dbState(d: Database): DbState {
  const j = d.latest_job;
  if (j && (j.status === 'running' || j.status === 'queued')) return 'embedding';
  if (j && (j.status === 'failed' || j.status === 'interrupted')) return 'failed';
  return d.out_of_date ? 'out_of_date' : 'ready';
}
export function jobPercent(d: Database): number {
  const p = d.latest_job?.progress;
  return p && p.total ? Math.round((p.completed / p.total) * 100) : 0;
}

function StateBadge({ d }: { d: Database }) {
  const s = dbState(d);
  if (s === 'embedding')
    return <StatusBadge tone="info" busy label={`Embedding ${jobPercent(d)}%`} />;
  if (s === 'failed') return <StatusBadge tone="danger" label="Failed" />;
  if (s === 'out_of_date') return <StatusBadge tone="warning" label="Out of date" />;
  return <StatusBadge tone="success" label="Ready" />;
}

export function DatabasesScreen() {
  const api = useApi();
  const qc = useQueryClient();
  const databases = useDatabases();
  const sources = useSources();
  const active = useActiveProject();
  const ctl = useListControls('databases', 'manual');
  const tagFilter = useTagFilter();
  const trash = useTrashActions();
  const recent = useRecordRecent();
  const openDb = (id: string) => {
    // The Open button is disabled while a database embeds; Enter, double-click and the menu must not get round it.
    const d = all.find((x) => x.id === id);
    if (d && dbState(d) === 'embedding') {
      toast({
        id: `db-embedding-${id}`,
        tone: 'info',
        title: `“${d.title}” is still embedding`,
        description: `It is ${jobPercent(d)}% done. You can open it when it finishes.`,
      });
      return;
    }
    recent.mutate({ kind: 'db', id });
    navigate(`/observe/${id}`);
  };
  const patch = usePatchDatabase();
  const embedChanges = useEmbedChanges();
  const addTo = useAddToDatabase();
  const cancel = useCancelJob();
  const [renaming, setRenaming] = useState<Database | null>(null);
  const [overrides, setOverrides] = useState<
    Record<string, { sort_order: number; pinned?: boolean }>
  >({});
  const [dropAt, setDropAt] = useState<{ id: string; after: boolean } | null>(null);

  const raw = useMemo(() => databases.data ?? [], [databases.data]);
  const all = useMemo(
    () => raw.map((d) => (overrides[d.id] ? { ...d, ...overrides[d.id] } : d)),
    [raw, overrides],
  );
  const projectIds = active.filtering ? active.itemIds('db') : null;
  const { focus, narrow } = useFocusParam(all.map((d) => d.id));

  const manual = ctl.sort === 'manual';
  const visible = useMemo(() => {
    const rows = all.filter(
      (d) =>
        matchesQuery(
          ctl.q,
          d.title,
          d.description,
          d.tags,
          d.model,
          d.source_titles,
          d.collection_name ?? '',
        ) &&
        tagFilter.matches(d.tags) &&
        (!narrow || !focus || d.id === focus) &&
        (!projectIds || projectIds.has(d.id)),
    );
    if (manual) return ordered(rows);
    const key = {
      title: (d: Database) => d.title,
      passages: (d: Database) => d.chunk_count,
      created: (d: Database) => d.created_at,
      model: (d: Database) => d.model,
    }[ctl.sort] as (d: Database) => string | number;
    return sortBy(rows, key ?? ((d: Database) => d.title), ctl.dir);
  }, [all, ctl.q, ctl.sort, ctl.dir, tagFilter, focus, narrow, projectIds, manual]);

  const commitOrder = useCallback(
    async (changes: OrderChange[] | null) => {
      if (!changes || changes.length === 0) return;
      setOverrides(
        Object.fromEntries(
          changes.map((c) => [
            c.id,
            { sort_order: c.sort_order, ...(c.pinned !== undefined ? { pinned: c.pinned } : {}) },
          ]),
        ),
      );
      const results = await Promise.all(
        changes.map((c) =>
          api.patchDatabase(c.id, {
            sort_order: c.sort_order,
            ...(c.pinned !== undefined ? { pinned: c.pinned } : {}),
          }),
        ),
      );
      await invalidateEntity(qc, 'database');
      setOverrides({});
      const bad = results.find((r) => !r.ok);
      if (bad && !bad.ok)
        toast({
          title: 'Could not save the order',
          description: bad.error.message,
          tone: 'danger',
        });
    },
    [api, qc],
  );

  const rebuild = useRebuildDatabase();
  const [rebuilding, setRebuilding] = useState<Database | null>(null);
  const retry = useCallback(
    (d: Database) => {
      const again = d.latest_job?.progress.rebuild; // a failed rebuild runs again with the options it was applying
      if (again)
        return attempt(rebuild.mutateAsync({ id: d.id, options: again }), 'Could not retry').then(
          (r) => {
            if (r) trackJob(r.job.id);
            return r;
          },
        );
      if (d.kind === 'collection')
        return attempt(embedChanges.mutateAsync(d.id), 'Could not retry');
      const ids = (sources.data ?? [])
        .filter((s) => s.databases.some((x) => x.id === d.id))
        .map((s) => s.id);
      return attempt(addTo.mutateAsync({ id: d.id, sourceIds: ids }), 'Could not retry');
    },
    [embedChanges, addTo, rebuild, sources.data],
  );
  const runEmbedChanges = (d: Database) =>
    void attempt(embedChanges.mutateAsync(d.id), 'Could not embed the changes').then((r) => {
      if (r) trackJob(r.job.id);
      if (r) toast({ title: `Embedding the new texts for “${d.title}”`, tone: 'success' });
    });

  const items = useMemo<DbItem[]>(
    () =>
      visible.map((d) => {
        const s = dbState(d);
        return {
          id: d.id,
          db: d,
          title: d.title,
          subtitle: `${d.kind === 'collection' ? `Collection “${d.collection_name ?? ''}”` : plural(d.member_count, 'text')}`,
          leading: 'databases',
          meta: <span>{plural(d.chunk_count, 'passage')}</span>,
          handles: (
            <>
              {manual ? (
                <span
                  className="lib-grab"
                  draggable
                  aria-hidden="true"
                  title="Drag to reorder"
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/plain', d.id);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                >
                  <Icon name="drag-handle" size={16} />
                </span>
              ) : (
                <span className="lib-grab lib-grab--off" aria-hidden="true" />
              )}
              <IconButton
                icon="pin"
                size="sm"
                className="lib-pin"
                pressed={d.pinned}
                label={d.pinned ? `Unpin ${d.title}` : `Pin ${d.title}`}
                onClick={() => void commitOrder(setPinned(all, d.id, !d.pinned))}
              />
            </>
          ),
          badges: (
            <>
              <StateBadge d={d} />
              {optionBadge(buildOptions(d)) ? (
                <Badge title={optionBadge(buildOptions(d))!.title}>
                  {optionBadge(buildOptions(d))!.label}
                </Badge>
              ) : null}
              <Badge title="Embedding model">{d.model}</Badge>
              <Badge title="Passage size">{chunkingLabel(d.chunking)}</Badge>
            </>
          ),
          tags: d.tags.length ? <TagChips tags={d.tags} /> : undefined,
          // The one action the row offers: the fix when the database needs one, otherwise Open. (Open stays on Enter,
          // double-click and the menu.)
          primaryAction:
            s === 'out_of_date'
              ? {
                  label: 'Embed changes',
                  icon: 'refresh',
                  onClick: () => runEmbedChanges(d),
                  persistent: true,
                }
              : s === 'failed'
                ? {
                    label: 'Retry',
                    icon: 'refresh',
                    onClick: () => void retry(d),
                    persistent: true,
                  }
                : {
                    label: 'Open',
                    icon: 'observe',
                    onClick: () => openDb(d.id),
                    disabledReason: s === 'embedding' ? 'Still embedding' : undefined,
                    persistent: true,
                  },
        };
      }),
    [visible, manual, all, commitOrder, retry],
  );

  const getActions = useCallback(
    (item: DbItem, group: readonly DbItem[]): readonly MenuAction[] => {
      if (group.length > 1)
        return [{ id: 'delete', label: 'Delete', icon: 'trash', shortcut: 'Del', danger: true }];
      const d = item.db;
      const s = dbState(d);
      const out: MenuAction[] = [
        {
          id: 'open',
          label: 'Open in Observe',
          icon: 'observe',
          shortcut: 'Enter',
          disabledReason: s === 'embedding' ? 'Still embedding' : undefined,
        },
        { id: 'rename', label: 'Rename', icon: 'edit', shortcut: 'F2' },
        { id: 'pin', label: d.pinned ? 'Unpin' : 'Pin to top', icon: 'pin' },
      ];
      if (manual) {
        out.push({ id: 'up', label: 'Move up', icon: 'chevron-up' });
        out.push({ id: 'down', label: 'Move down', icon: 'chevron-down' });
      }
      if (d.kind === 'sources')
        out.push({ id: 'add', label: 'Add sources…', icon: 'plus', separatorBefore: true });
      if (s !== 'embedding')
        out.push({ id: 'rebuild', label: 'Rebuild with these options…', icon: 'refresh' });
      if (s === 'out_of_date') out.push({ id: 'changes', label: 'Embed changes', icon: 'refresh' });
      if (s === 'failed') out.push({ id: 'retry', label: 'Retry', icon: 'refresh' });
      if (s === 'embedding') out.push({ id: 'cancel', label: 'Cancel embedding', icon: 'close' });
      out.push({ id: 'delete', label: 'Delete', icon: 'trash', shortcut: 'Del', danger: true });
      return out;
    },
    [manual],
  );

  const onAction = (id: string, group: readonly DbItem[]) => {
    const d = group[0]?.db;
    if (!d) return;
    switch (id) {
      case 'open':
        return openDb(d.id);
      case 'rename':
        return setRenaming(d);
      case 'pin':
        return void commitOrder(setPinned(all, d.id, !d.pinned));
      case 'up':
        return void commitOrder(step(all, d.id, -1));
      case 'down':
        return void commitOrder(step(all, d.id, 1));
      case 'add':
        return openEmbed({ subject: 'sources', existingDbId: d.id, allowPick: true });
      case 'rebuild':
        return setRebuilding(d);
      case 'changes':
        return runEmbedChanges(d);
      case 'retry':
        return void retry(d);
      case 'cancel':
        if (d.latest_job) void attempt(cancel.mutateAsync(d.latest_job.id), 'Could not cancel');
        return;
      case 'delete':
        return void trash.moveToTrash(
          'db',
          group.map((g) => ({ id: g.db.id, title: g.db.title })),
          'database',
        );
      default:
    }
  };

  // Drag and drop reordering, delegated to the grid: rows carry data-item-id.
  const rowAt = (e: DragEvent) => {
    const cell = (e.target as HTMLElement).closest<HTMLElement>('[data-item-id]');
    if (!cell) return null;
    const r = cell.getBoundingClientRect();
    return { id: cell.dataset['itemId']!, after: e.clientY > r.top + r.height / 2 };
  };

  const spec: HeaderSpec = {
    title: 'Databases',
    subtitle: listSubtitle(
      databases.isPending,
      all.length,
      'database',
      '. Pin the ones you use most.',
      visible.length,
    ),
    search: { value: ctl.q, onChange: ctl.setQ, placeholder: 'Search databases' },
    filters: [
      ...focusChip(narrow && focus !== '', all.find((d) => d.id === focus)?.title, '/databases'),
      ...projectChip(active.project, true, () => active.setProjectId(null), !active.filtering),
      ...tagFilter.chips,
    ],
    view: { value: ctl.view, onChange: ctl.setView },
    sort: {
      value: ctl.sort,
      direction: ctl.dir,
      options: [
        { value: 'manual', label: 'Pinned first, manual' },
        { value: 'title', label: 'Title' },
        { value: 'passages', label: 'Passages' },
        { value: 'model', label: 'Model' },
        { value: 'created', label: 'Date created' },
      ],
      onChange: ctl.setSort,
      directionDisabledReason: manual
        ? 'This order is set by hand (pins first). Choose another sort to reverse it.'
        : undefined,
    },
    primary: { label: 'New database', icon: 'plus', onClick: () => openEmbed({ allowPick: true }) },
    extra: <TagFilter filter={tagFilter} available={tagsUsedBy(all)} />,
  };

  const commands: Command[] = [
    {
      id: 'databases.new',
      title: 'New database…',
      section: 'Library',
      icon: 'plus',
      run: () => openEmbed({ allowPick: true }),
    },
    {
      id: 'tags.manage',
      title: 'Manage tags…',
      section: 'Library',
      icon: 'tag',
      run: () => openTagManager(),
    },
  ];
  return (
    <ScreenFrame header={spec} commands={commands}>
      <div className="lib-screen" data-testid="screen-databases">
        <div
          className="lib-dnd"
          onDragOver={(e) => {
            if (!manual) return;
            const at = rowAt(e);
            if (at) {
              e.preventDefault();
              setDropAt(at);
            }
          }}
          onDragLeave={() => setDropAt(null)}
          onDrop={(e) => {
            const at = rowAt(e);
            const drag = e.dataTransfer.getData('text/plain');
            setDropAt(null);
            if (!manual || !at || !drag) return;
            e.preventDefault();
            const moved = moveTo(all, drag, at.id, at.after);
            if (moved === null)
              toast({ title: 'Pinned databases stay above unpinned ones', tone: 'info' });
            else void commitOrder(moved);
          }}
          data-drop={dropAt ? `${dropAt.id}:${dropAt.after ? 'after' : 'before'}` : undefined}
        >
          <LibraryView<DbItem>
            label="Databases"
            items={items}
            view={ctl.view}
            state={listState(databases)}
            errorMessage={errorText(databases)}
            onRetry={() => void databases.refetch()}
            splitId="databases"
            stateKey="databases"
            inspectorLabel="Database details"
            inspectorCollapsed={ctl.collapsed}
            onInspectorCollapsedChange={ctl.setCollapsed}
            getActions={getActions}
            getBulkActions={() => [{ id: 'delete', label: 'Delete', icon: 'trash', danger: true }]}
            onAction={onAction}
            onOpen={(i) => openDb(i.db.id)}
            empty={
              all.length === 0 ? (
                <EmptyState
                  illustration="orbit"
                  title="No databases yet"
                  description="Embed source texts or a collection to explore and compose with."
                  actions={
                    <Button
                      variant="primary"
                      icon="plus"
                      onClick={() => openEmbed({ allowPick: true })}
                    >
                      New database
                    </Button>
                  }
                />
              ) : (
                <NoMatches
                  noun="databases"
                  project={active.filtering ? active.project : null}
                  filtered={ctl.q !== '' || tagFilter.selected.length > 0 || narrow}
                  onClear={() => {
                    ctl.setQ('');
                    tagFilter.clear();
                    if (focus) navigate('/databases');
                  }}
                />
              )
            }
            renderInspector={(sel) => (
              <DatabaseInspector
                selected={sel.map((s) => s.db)}
                onOpen={(d) => openDb(d.id)}
                onAdd={(d) =>
                  openEmbed({ subject: 'sources', existingDbId: d.id, allowPick: true })
                }
                onChanges={runEmbedChanges}
                onRebuild={setRebuilding}
                onRetry={(d) => void retry(d)}
                onCancel={(d) =>
                  d.latest_job &&
                  void attempt(cancel.mutateAsync(d.latest_job.id), 'Could not cancel')
                }
                onDelete={(d) =>
                  void trash.moveToTrash('db', [{ id: d.id, title: d.title }], 'database')
                }
                patch={(id, fields) => patch.mutateAsync({ id, fields })}
                saving={patch.isPending}
                onDeleteMany={(list) =>
                  void trash.moveToTrash(
                    'db',
                    list.map((x) => ({ id: x.id, title: x.title })),
                    'database',
                  )
                }
              />
            )}
          />
        </div>
        <PromptDialog
          open={renaming !== null}
          onOpenChange={(o) => !o && setRenaming(null)}
          title="Rename database"
          label="Title"
          initial={renaming?.title ?? ''}
          confirmLabel="Rename"
          onSubmit={async (title) => {
            if (renaming) await patch.mutateAsync({ id: renaming.id, fields: { title } });
          }}
        />
        <RebuildSheet database={rebuilding} onClose={() => setRebuilding(null)} />
        <EmbedHost />
        <ImportHost />
        <TagManagerHost />
      </div>
    </ScreenFrame>
  );
}

function DatabaseInspector({
  selected,
  onOpen,
  onAdd,
  onChanges,
  onRebuild,
  onRetry,
  onCancel,
  onDelete,
  onDeleteMany,
  patch,
  saving,
}: {
  selected: readonly Database[];
  onDeleteMany: (d: readonly Database[]) => void;
  onOpen: (d: Database) => void;
  onAdd: (d: Database) => void;
  onChanges: (d: Database) => void;
  onRebuild: (d: Database) => void;
  onRetry: (d: Database) => void;
  onCancel: (d: Database) => void;
  onDelete: (d: Database) => void;
  patch: (
    id: string,
    fields: { title?: string; description?: string; tags?: string[] },
  ) => Promise<unknown>;
  saving: boolean;
}) {
  if (selected.length === 0)
    return (
      <EmptyState
        compact
        illustration="orbit"
        title="Select a database"
        description="Its model, passages and status show here."
      />
    );
  if (selected.length > 1)
    return (
      <MultiInspector
        noun="database"
        items={selected.map((d) => ({ id: d.id, title: d.title, tags: d.tags }))}
        onSaveTags={(id, tags) => patch(id, { tags })}
        projectKind="db"
        onDelete={() => onDeleteMany(selected)}
      />
    );
  const d = selected[0]!;
  const s = dbState(d);
  const job = d.latest_job;
  return (
    <div className="lib-insp" data-testid="inspector-database" key={d.id}>
      <div>
        <InlineEdit
          label="Title"
          value={d.title}
          textClassName="t-title"
          validate={(v) => (v ? null : 'A database needs a title')}
          onCommit={(v) => patch(d.id, { title: v })}
        />
        <div style={{ marginTop: 4 }}>
          <InlineEdit
            label="Description"
            value={d.description}
            placeholder="Add a description"
            multiline
            onCommit={(v) => patch(d.id, { description: v })}
          />
        </div>
        <div className="lib-pills" style={{ marginTop: 8 }}>
          <StateBadge d={d} />
          {d.pinned ? <Badge>Pinned</Badge> : null}
          {saving ? <span className="t-meta">Saving…</span> : null}
        </div>
      </div>

      {s === 'embedding' && job ? (
        <div className="lib-banner lib-banner--info" data-testid="db-progress">
          <p>
            {job.progress.stage || 'Embedding'}: {job.progress.completed} of {job.progress.total}
          </p>
          <div
            className="lib-progress"
            role="progressbar"
            aria-valuenow={jobPercent(d)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Embedding progress"
          >
            <span style={{ width: `${jobPercent(d)}%` }} />
          </div>
          <div className="lib-bar">
            <Button size="sm" onClick={() => onCancel(d)}>
              Cancel embedding
            </Button>
          </div>
        </div>
      ) : null}
      {s === 'failed' ? (
        <div className="lib-banner lib-banner--danger" role="alert" data-testid="db-failed">
          <p>Embedding failed{job?.error ? `: ${job.error.message}` : '.'}</p>
          <div className="lib-bar">
            <Button size="sm" icon="refresh" onClick={() => onRetry(d)}>
              Retry
            </Button>
          </div>
        </div>
      ) : null}
      {s === 'out_of_date' ? (
        <div className="lib-banner" data-testid="db-out-of-date">
          <p>
            The collection changed since embedding
            {d.pending_members ? `: ${plural(d.pending_members, 'new text')} waiting` : ''}
            {d.removed_members ? `, ${plural(d.removed_members, 'text')} removed` : ''}.
          </p>
          <div className="lib-bar">
            <Button size="sm" variant="primary" onClick={() => onChanges(d)}>
              Embed changes
            </Button>
          </div>
        </div>
      ) : null}

      {(d.passages_out_of_date ?? 0) > 0 && s !== 'embedding' ? (
        <PassageUpdate database={d} />
      ) : null}

      <div className="lib-insp__actions">
        <Button
          variant="primary"
          icon="observe"
          disabledReason={s === 'embedding' ? 'Still embedding' : undefined}
          onClick={() => onOpen(d)}
        >
          Open in Observe
        </Button>
        {d.kind === 'sources' ? (
          <Button icon="plus" onClick={() => onAdd(d)}>
            Add sources…
          </Button>
        ) : null}
        <Button
          icon="refresh"
          data-testid="db-rebuild"
          disabledReason={s === 'embedding' ? 'Still embedding' : undefined}
          onClick={() => onRebuild(d)}
        >
          Rebuild with these options…
        </Button>
      </div>

      <InspectorSection title="Details">
        <dl style={{ margin: 0 }}>
          <KeyValue label="Model">{d.model}</KeyValue>
          <KeyValue label="Passage size">{chunkingLabel(d.chunking)}</KeyValue>
          <KeyValue label="Dimensions">{d.dimension}</KeyValue>
          <KeyValue label="Build options">
            <span data-testid="db-options">{optionsSummary(buildOptions(d))}</span>
          </KeyValue>
          <KeyValue label="Passages">{d.chunk_count.toLocaleString('en-US')}</KeyValue>
          <KeyValue label="Texts">{d.member_count}</KeyValue>
          {d.kind === 'collection' ? (
            <KeyValue label="Collection">{d.collection_name}</KeyValue>
          ) : null}
          <KeyValue label="Created">{relativeTime(d.created_at)}</KeyValue>
        </dl>
      </InspectorSection>

      {d.source_titles.length ? (
        <InspectorSection title="Source texts">
          <ul className="lib-insp__list" aria-label="Source texts in this database">
            {d.source_titles.map((t) => (
              <li key={t} className="lib-insp__item">
                <span className="lib-ellipsis">{t}</span>
              </li>
            ))}
          </ul>
        </InspectorSection>
      ) : null}

      <InspectorSection title="Tags">
        <EditableTags
          label={`Tags of ${d.title}`}
          value={d.tags}
          onChange={(tags) => void attempt(patch(d.id, { tags }), 'Could not save the tags')}
        />
      </InspectorSection>

      <InspectorSection title="Projects">
        <ProjectMembership kind="db" itemId={d.id} itemTitle={d.title} />
      </InspectorSection>

      <div className="lib-insp__actions">
        <Button variant="danger" icon="trash" onClick={() => onDelete(d)}>
          Delete
        </Button>
      </div>
    </div>
  );
}
