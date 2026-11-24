import { friendlyQuery } from '../observe/lib/format';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Button, EmptyState, InlineEdit, LibraryView, useTextOverflows } from '../../ui';
import type { Command, HeaderSpec, LibraryItem, MenuAction } from '../../ui';
import { useDatabases, useGroup, useGroups, usePatchGroup } from '../../api/queries';
import type { Database, Group } from '../../api/types';
import { navigate } from '../../app/router';
import { ProjectMembership } from '../projects/ProjectMembership';
import {
  InspectorSection,
  KeyValue,
  MultiInspector,
  NoMatches,
  PromptDialog,
  errorText,
  listState,
  projectChip,
  useTrashActions,
} from '../library/common';
import { matchesQuery, sortBy, useListControls } from '../library/controls';
import { focusChip, useFocusParam } from '../library/focus';
import { listSubtitle, plural, relativeTime } from '../library/format';
import { useGroupUsage } from './usage';
import { ScreenFrame, useActiveProject } from '../library/shell-adapter';

interface GroupRow extends LibraryItem {
  group: Group;
}

const QUERY_ROW_CHARS = 70;
/** Passages shown in the inspector before the rest are left to Observe. */
const INSPECTOR_PASSAGES = 5;
/** A passage is clamped to this many lines (and gets a "Show more" toggle) when it is longer than one line more. */
const PASSAGE_LINES = 3;

/** Pure: a query on one line, cut with an ellipsis. */
export function shortQuery(text: string, max = QUERY_ROW_CHARS): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
}

export const observeLink = (g: Group): string => `/observe/${g.db_id}?group=${g.id}`;
export const composeLink = (g: Group): string => `/compose/new?group_id=${g.id}`;

export function GroupsScreen() {
  const groups = useGroups();
  const databases = useDatabases();
  const active = useActiveProject();
  const ctl = useListControls('groups', 'saved', 'desc');
  const trash = useTrashActions();
  const patch = usePatchGroup();
  const usage = useGroupUsage(true);
  const [renaming, setRenaming] = useState<Group | null>(null);
  /** Deleting a group some variant was made from: the toast says so, because Trash keeps it until those go. */
  const moveGroups = (list: readonly Group[]) =>
    trash.moveToTrash(
      'group',
      list.map((g) => ({ id: g.id, title: g.name })),
      'group',
      undefined,
      (id) => (usage.data?.[id] ?? []).map((u) => `“${u.variantName}” of “${u.textTitle}”`),
    );

  const all = useMemo(() => groups.data ?? [], [groups.data]);
  const dbById = useMemo(
    () => new Map<string, Database>((databases.data ?? []).map((d) => [d.id, d])),
    [databases.data],
  );
  const projectIds = active.filtering ? active.itemIds('group') : null;
  const { focus, narrow } = useFocusParam(all.map((g) => g.id));

  const visible = useMemo(() => {
    const rows = all.filter(
      (g) =>
        matchesQuery(
          ctl.q,
          g.name,
          g.description,
          g.query_text,
          dbById.get(g.db_id)?.title ?? '',
        ) &&
        (!narrow || !focus || g.id === focus) &&
        (!projectIds || projectIds.has(g.id)),
    );
    const key = {
      name: (g: Group) => g.name,
      passages: (g: Group) => g.member_count,
      saved: (g: Group) => g.created_at,
    }[ctl.sort] as (g: Group) => string | number;
    return sortBy(rows, key ?? ((g: Group) => g.name), ctl.dir);
  }, [all, ctl.q, ctl.sort, ctl.dir, dbById, focus, narrow, projectIds]);

  const items = useMemo<GroupRow[]>(
    () =>
      visible.map((g) => ({
        id: g.id,
        group: g,
        title: g.name,
        subtitle: `${shortQuery(friendlyQuery(g.query_text))} · ${dbById.get(g.db_id)?.title ?? 'Database'}`,
        leading: 'layers',
        meta: `${plural(g.member_count, 'passage')} · ${relativeTime(g.created_at)}`,
        primaryAction: {
          label: 'Open in Observe',
          icon: 'arrow-right',
          onClick: () => navigate(observeLink(g)),
        },
      })),
    [visible, dbById],
  );

  const getActions = useCallback(
    (_item: GroupRow, group: readonly GroupRow[]): readonly MenuAction[] =>
      group.length > 1
        ? [{ id: 'delete', label: 'Delete', icon: 'trash', shortcut: 'Del', danger: true }]
        : [
            { id: 'observe', label: 'Open in Observe', icon: 'observe', shortcut: 'Enter' },
            { id: 'compose', label: 'Open in Compose', icon: 'compose' },
            { id: 'rename', label: 'Rename', icon: 'edit', shortcut: 'F2' },
            { id: 'delete', label: 'Delete', icon: 'trash', shortcut: 'Del', danger: true },
          ],
    [],
  );

  const onAction = (id: string, group: readonly GroupRow[]) => {
    const g = group[0]?.group;
    if (!g) return;
    if (id === 'observe') navigate(observeLink(g));
    else if (id === 'compose') navigate(composeLink(g));
    else if (id === 'rename') setRenaming(g);
    else if (id === 'delete') void moveGroups(group.map((r) => r.group));
  };

  const spec: HeaderSpec = {
    title: 'Groups',
    subtitle: listSubtitle(
      groups.isPending,
      all.length,
      'group',
      '. Passages you saved from Observe, ready to compose with.',
      visible.length,
    ),
    search: { value: ctl.q, onChange: ctl.setQ, placeholder: 'Search groups' },
    filters: [
      ...focusChip(narrow && focus !== '', all.find((g) => g.id === focus)?.name, '/groups'),
      ...projectChip(active.project, true, () => active.setProjectId(null), !active.filtering),
    ],
    sort: {
      value: ctl.sort,
      direction: ctl.dir,
      options: [
        { value: 'saved', label: 'Date saved' },
        { value: 'name', label: 'Name' },
        { value: 'passages', label: 'Passages' },
      ],
      onChange: ctl.setSort,
    },
    primary: { label: 'Open Observe', icon: 'observe', onClick: () => navigate('/observe') },
  };

  const commands: Command[] = [];
  return (
    <ScreenFrame header={spec} commands={commands}>
      <div className="lib-screen" data-testid="screen-groups">
        <LibraryView<GroupRow>
          label="Groups"
          items={items}
          view="list"
          state={listState(groups)}
          errorMessage={errorText(groups)}
          onRetry={() => void groups.refetch()}
          splitId="groups"
          stateKey="groups"
          rowHeight={60}
          metaWidth={180}
          inspectorLabel="Group details"
          inspectorCollapsed={ctl.collapsed}
          onInspectorCollapsedChange={ctl.setCollapsed}
          getActions={getActions}
          getBulkActions={() => [{ id: 'delete', label: 'Delete', icon: 'trash', danger: true }]}
          onAction={onAction}
          onOpen={(i) => navigate(observeLink(i.group))}
          empty={
            all.length === 0 ? (
              <EmptyState
                illustration="orbit"
                title="No groups yet"
                description="A group is a set of passages you keep from a query in Observe. Run a query, then save its passages as a group to keep them here and compose with them."
                actions={
                  <Button variant="primary" icon="observe" onClick={() => navigate('/observe')}>
                    Go to Observe
                  </Button>
                }
              />
            ) : (
              <NoMatches
                noun="groups"
                project={active.filtering ? active.project : null}
                filtered={ctl.q !== '' || narrow}
                onClear={() => {
                  ctl.setQ('');
                  if (focus) navigate('/groups');
                }}
              />
            )
          }
          renderInspector={(sel) => (
            <GroupInspector
              selected={sel.map((s) => s.group)}
              database={(g) => dbById.get(g.db_id)}
              onRename={(g, name) => patch.mutateAsync({ id: g.id, fields: { name } })}
              onDescribe={(g, description) =>
                patch.mutateAsync({ id: g.id, fields: { description } })
              }
              saving={patch.isPending}
              onDelete={(g) => void moveGroups([g])}
              onDeleteMany={(list) => void moveGroups(list)}
            />
          )}
        />
        <PromptDialog
          open={renaming !== null}
          onOpenChange={(o) => !o && setRenaming(null)}
          title="Rename group"
          label="Name"
          initial={renaming?.name ?? ''}
          confirmLabel="Rename"
          onSubmit={async (name) => {
            if (renaming) await patch.mutateAsync({ id: renaming.id, fields: { name } });
          }}
        />
      </div>
    </ScreenFrame>
  );
}

/** A passage clamped to three lines, with a toggle when more than four lines would be hidden by it. */
export function ClampedPassage({ text, label }: { text: string; label: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLParagraphElement>(null);
  const long = useTextOverflows(ref, PASSAGE_LINES, [text]);
  return (
    <div className="lib-passage">
      <p ref={ref} className={open || !long ? 'lib-passage__text' : 'lib-passage__text is-clamped'}>
        {text}
      </p>
      {long ? (
        <button
          type="button"
          className="lib-link lib-passage__more"
          aria-expanded={open}
          aria-label={`${open ? 'Show less of' : 'Show more of'} ${label}`}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? 'Show less' : 'Show more'}
        </button>
      ) : null}
    </div>
  );
}

function GroupInspector({
  selected,
  database,
  onRename,
  onDescribe,
  onDelete,
  onDeleteMany,
  saving,
}: {
  selected: readonly Group[];
  onDeleteMany: (g: readonly Group[]) => void;
  database: (g: Group) => Database | undefined;
  onRename: (g: Group, name: string) => Promise<unknown>;
  onDescribe: (g: Group, description: string) => Promise<unknown>;
  onDelete: (g: Group) => void;
  saving: boolean;
}) {
  const first = selected.length === 1 ? selected[0] : undefined;
  const detail = useGroup(first?.id);
  const usage = useGroupUsage(Boolean(first));
  if (selected.length === 0)
    return (
      <EmptyState
        compact
        illustration="orbit"
        title="Select a group"
        description="Its query, database and first passages show here."
      />
    );
  if (selected.length > 1)
    return (
      <MultiInspector
        noun="group"
        items={selected.map((g) => ({ id: g.id, title: g.name }))}
        projectKind="group"
        onDelete={() => onDeleteMany(selected)}
      />
    );
  const g = selected[0]!;
  const db = database(g);
  const members = (detail.data?.members ?? []).filter((m) => !m.excluded);
  const uses = usage.data?.[g.id] ?? [];
  return (
    <div className="lib-insp" data-testid="inspector-group" key={g.id}>
      <div>
        <InlineEdit
          label="Name"
          value={g.name}
          textClassName="t-title"
          validate={(v) => (v ? null : 'A group needs a name')}
          onCommit={(v) => onRename(g, v)}
        />
        <div style={{ marginTop: 4 }}>
          <InlineEdit
            label="Description"
            value={g.description}
            placeholder="Add a description"
            multiline
            onCommit={(v) => onDescribe(g, v)}
          />
        </div>
        <p className="lib-insp__sub">
          {plural(g.member_count, 'passage')} · saved {relativeTime(g.created_at)}
          {saving ? ' · Saving…' : ''}
        </p>
      </div>
      <div className="lib-insp__actions">
        <Button variant="primary" icon="observe" onClick={() => navigate(observeLink(g))}>
          Open in Observe
        </Button>
        <Button icon="compose" onClick={() => navigate(composeLink(g))}>
          Open in Compose
        </Button>
      </div>

      <InspectorSection title="Details">
        <dl style={{ margin: 0 }}>
          <KeyValue label="Database">
            {db ? (
              <button
                type="button"
                className="lib-link"
                onClick={() => navigate(`/databases?focus=${db.id}`)}
              >
                {db.title}
              </button>
            ) : (
              'Not found'
            )}
          </KeyValue>
          <KeyValue label="Query">
            <span data-testid="group-query">{friendlyQuery(g.query_text)}</span>
          </KeyValue>
          <KeyValue label="Model">{g.model}</KeyValue>
        </dl>
      </InspectorSection>

      <InspectorSection title="First passages">
        {detail.isPending ? <p className="t-meta">Loading passages…</p> : null}
        {detail.isSuccess && members.length === 0 ? (
          <p className="t-meta">No passages are kept in this group.</p>
        ) : null}
        <ol className="lib-insp__list" aria-label="First passages of this group">
          {members.slice(0, INSPECTOR_PASSAGES).map((m) => (
            <li key={m.chunk_id} className="lib-insp__item lib-passage-item">
              <span className="t-meta">{m.source_title}</span>
              <ClampedPassage text={m.text} label={`passage ${m.rank} of ${g.name}`} />
            </li>
          ))}
        </ol>
        {members.length > INSPECTOR_PASSAGES ? (
          <p className="t-meta">
            And {plural(members.length - INSPECTOR_PASSAGES, 'more passage')}. Open the group in
            Observe to read them all.
          </p>
        ) : null}
      </InspectorSection>

      <InspectorSection title="Used by variants">
        {usage.isPending ? <p className="t-meta">Looking for variants…</p> : null}
        {usage.isError ? <p className="t-meta">Could not check which variants use it.</p> : null}
        {usage.isSuccess && uses.length === 0 ? (
          <p className="t-meta">No variant uses this group yet. Open it in Compose to start one.</p>
        ) : null}
        <ul className="lib-insp__list" aria-label="Variants made from this group">
          {uses.map((u) => (
            <li key={u.variantId} className="lib-insp__item" data-testid="group-use">
              <button
                type="button"
                className="lib-link lib-grow lib-ellipsis"
                title={`${u.variantName} of ${u.textTitle}`}
                onClick={() => navigate(`/compose/${u.textId}?variant=${u.variantId}`)}
              >
                {u.variantName}
              </button>
              <span className="t-meta lib-ellipsis">{u.textTitle}</span>
            </li>
          ))}
        </ul>
      </InspectorSection>

      <InspectorSection title="Projects">
        <ProjectMembership kind="group" itemId={g.id} itemTitle={g.name} />
      </InspectorSection>

      <div className="lib-insp__actions">
        <Button variant="danger" icon="trash" onClick={() => onDelete(g)}>
          Delete
        </Button>
      </div>
    </div>
  );
}
