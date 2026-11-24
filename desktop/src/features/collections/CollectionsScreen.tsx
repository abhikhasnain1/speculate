import { Fragment, useCallback, useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  IconButton,
  InlineEdit,
  LibraryView,
  SearchField,
  StatusBadge,
  toast,
  toastUndo,
} from '../../ui';
import type { Command, HeaderSpec, LibraryItem, MenuAction } from '../../ui';
import {
  useAddCollectionMembers,
  useCollections,
  useCreateCollection,
  useDatabases,
  useEmbedChanges,
  usePatchCollection,
  useRemoveCollectionMember,
  useSources,
} from '../../api/queries';
import type { Collection, Database } from '../../api/types';
import { navigate } from '../../app/router';
import { useRecordRecent } from '../../shell/api';
import { EmbedHost, openEmbed } from '../embed';
import { ImportHost, openImport } from '../sources/ImportSheet';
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
  MultiInspector,
  PromptDialog,
  attempt,
  errorText,
  NoMatches,
  listState,
  projectChip,
  useTrashActions,
} from '../library/common';
import { matchesQuery, sortBy, useListControls } from '../library/controls';
import { focusChip, useFocusParam } from '../library/focus';
import { listSubtitle, plural, relativeTime } from '../library/format';
import {
  ScreenFrame,
  canReveal,
  pickFolder,
  trackJob,
  useActiveProject,
} from '../library/shell-adapter';

interface CollectionItem extends LibraryItem {
  col: Collection;
}

export function dbBadge(d: Database) {
  const job = d.latest_job;
  if (job && (job.status === 'running' || job.status === 'queued')) {
    const pct = job.progress.total
      ? Math.round((job.progress.completed / job.progress.total) * 100)
      : 0;
    return <StatusBadge tone="info" busy label={`Embedding ${pct}%`} />;
  }
  if (job && (job.status === 'failed' || job.status === 'interrupted'))
    return <StatusBadge tone="danger" label="Failed" />;
  if (d.out_of_date) return <StatusBadge tone="warning" label="Out of date" />;
  return <StatusBadge tone="success" label="Ready" />;
}

async function importFolder(): Promise<void> {
  openImport({ paths: await pickFolder('Choose a folder to import') });
}

export function CollectionsScreen() {
  const collections = useCollections();
  const databases = useDatabases();
  const active = useActiveProject();
  const ctl = useListControls('collections', 'name');
  const tagFilter = useTagFilter();
  const trash = useTrashActions();
  const recent = useRecordRecent();
  const patch = usePatchCollection();
  const create = useCreateCollection();
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<Collection | null>(null);
  const [addingTo, setAddingTo] = useState<Collection | null>(null);

  const all = useMemo(() => collections.data ?? [], [collections.data]);
  const dbs = useMemo(() => databases.data ?? [], [databases.data]);
  const projectIds = active.filtering ? active.itemIds('collection') : null;
  const { focus, narrow } = useFocusParam(all.map((c) => c.id));

  const visible = useMemo(() => {
    const rows = all.filter(
      (c) =>
        matchesQuery(
          ctl.q,
          c.name,
          c.description,
          c.tags,
          c.sources.map((s) => s.title),
        ) &&
        tagFilter.matches(c.tags) &&
        (!narrow || !focus || c.id === focus) &&
        (!projectIds || projectIds.has(c.id)),
    );
    const key = {
      name: (c: Collection) => c.name,
      members: (c: Collection) => c.member_count,
      created: (c: Collection) => c.created_at,
    }[ctl.sort] as (c: Collection) => string | number;
    return sortBy(rows, key ?? ((c: Collection) => c.name), ctl.dir);
  }, [all, ctl.q, ctl.sort, ctl.dir, tagFilter, focus, narrow, projectIds]);

  const open = (c: Collection) => {
    recent.mutate({ kind: 'collection', id: c.id });
    navigate(`/sources?collection=${c.id}`);
  };
  const embed = (c: Collection) => openEmbed({ subject: 'collection', collectionId: c.id });

  const items = useMemo<CollectionItem[]>(
    () =>
      visible.map((c) => {
        const built = dbs.filter((d) => d.collection_id === c.id);
        return {
          id: c.id,
          col: c,
          title: c.name,
          // The count leads the line, so it stays visible when the list is too narrow for a column of its own (F20).
          subtitle:
            c.member_count === 0
              ? 'No texts yet'
              : `${plural(c.member_count, 'text')} · ${
                  c.description ||
                  c.sources
                    .slice(0, 3)
                    .map((s) => s.title)
                    .join(', ')
                }`,
          leading: 'collections',
          badges: (
            <>
              {built.slice(0, 2).map((d) => (
                <Fragment key={d.id}>
                  {dbBadge(d)}
                  <Badge title={`Database: ${d.title}`}>{d.title}</Badge>
                </Fragment>
              ))}
              {built.length > 2 ? <span className="t-meta">+{built.length - 2}</span> : null}
            </>
          ),
          tags: c.tags.length ? <TagChips tags={c.tags} /> : undefined,
          primaryAction: { label: 'Open', icon: 'arrow-right', onClick: () => open(c) },
        };
      }),
    [visible, dbs],
  );

  const getActions = useCallback(
    (item: CollectionItem, group: readonly CollectionItem[]): readonly MenuAction[] => {
      const one = group.length === 1;
      return [
        ...(one
          ? ([
              { id: 'open', label: 'Open', icon: 'arrow-right', shortcut: 'Enter' },
              { id: 'rename', label: 'Rename', icon: 'edit', shortcut: 'F2' },
              { id: 'add', label: 'Add sources…', icon: 'plus' },
              {
                id: 'embed',
                label: 'Embed…',
                icon: 'databases',
                disabledReason:
                  item.col.member_count === 0 ? 'Add at least one source text first' : undefined,
              },
            ] as MenuAction[])
          : []),
        { id: 'delete', label: 'Delete', icon: 'trash', shortcut: 'Del', danger: true },
      ];
    },
    [],
  );

  const onAction = (id: string, group: readonly CollectionItem[]) => {
    const c = group[0]?.col;
    if (!c) return;
    if (id === 'open') open(c);
    else if (id === 'rename') setRenaming(c);
    else if (id === 'add') setAddingTo(c);
    else if (id === 'embed') embed(c);
    else if (id === 'delete')
      void trash.moveToTrash(
        'collection',
        group.map((g) => ({ id: g.col.id, title: g.col.name })),
        'collection',
      );
  };

  const spec: HeaderSpec = {
    title: 'Collections',
    subtitle: listSubtitle(
      collections.isPending,
      all.length,
      'collection',
      '. Group source texts, then build one database from them.',
      visible.length,
    ),
    search: { value: ctl.q, onChange: ctl.setQ, placeholder: 'Search collections' },
    filters: [
      ...focusChip(narrow && focus !== '', all.find((c) => c.id === focus)?.name, '/collections'),
      ...projectChip(active.project, true, () => active.setProjectId(null), !active.filtering),
      ...tagFilter.chips,
    ],
    view: { value: ctl.view, onChange: ctl.setView },
    sort: {
      value: ctl.sort,
      direction: ctl.dir,
      options: [
        { value: 'name', label: 'Name' },
        { value: 'members', label: 'Texts' },
        { value: 'created', label: 'Date created' },
      ],
      onChange: ctl.setSort,
    },
    primary: { label: 'New collection', icon: 'plus', onClick: () => setCreating(true) },
    extra: <TagFilter filter={tagFilter} available={tagsUsedBy(all)} />,
  };

  const commands: Command[] = [
    {
      id: 'collections.new',
      title: 'New collection',
      section: 'Library',
      icon: 'plus',
      run: () => setCreating(true),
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
      <div className="lib-screen" data-testid="screen-collections">
        <LibraryView<CollectionItem>
          label="Collections"
          items={items}
          view={ctl.view}
          state={listState(collections)}
          errorMessage={errorText(collections)}
          onRetry={() => void collections.refetch()}
          splitId="collections"
          stateKey="collections"
          inspectorLabel="Collection details"
          inspectorCollapsed={ctl.collapsed}
          onInspectorCollapsedChange={ctl.setCollapsed}
          getActions={getActions}
          getBulkActions={() => [{ id: 'delete', label: 'Delete', icon: 'trash', danger: true }]}
          onAction={onAction}
          onOpen={(i) => open(i.col)}
          empty={
            all.length === 0 ? (
              <EmptyState
                illustration="tray"
                title="No collections yet"
                description="A collection groups source texts so you can build one database from them. The quickest way to make one is to import a folder: the collection is named after it."
                actions={
                  <Button
                    variant="primary"
                    icon="collections"
                    onClick={() => (canReveal() ? void importFolder() : openImport())}
                  >
                    Import a folder
                  </Button>
                }
              />
            ) : (
              <NoMatches
                noun="collections"
                project={active.filtering ? active.project : null}
                filtered={ctl.q !== '' || tagFilter.selected.length > 0 || narrow}
                onClear={() => {
                  ctl.setQ('');
                  tagFilter.clear();
                  if (focus) navigate('/collections');
                }}
              />
            )
          }
          renderInspector={(sel) => (
            <CollectionInspector
              selected={sel.map((s) => s.col)}
              databases={dbs}
              onAdd={setAddingTo}
              onEmbed={embed}
              onOpen={open}
              onDelete={(c) =>
                void trash.moveToTrash('collection', [{ id: c.id, title: c.name }], 'collection')
              }
              saving={patch.isPending}
              patch={(id, fields) => patch.mutateAsync({ id, fields })}
              onDeleteMany={(list) =>
                void trash.moveToTrash(
                  'collection',
                  list.map((c) => ({ id: c.id, title: c.name })),
                  'collection',
                )
              }
            />
          )}
        />
        <PromptDialog
          open={creating}
          onOpenChange={setCreating}
          title="New collection"
          label="Name"
          placeholder="Collection name"
          confirmLabel="Create"
          onSubmit={async (name) => {
            const c = await create.mutateAsync({ name });
            toast({ title: `Created “${c.name}”`, tone: 'success' });
          }}
        />
        <PromptDialog
          open={renaming !== null}
          onOpenChange={(o) => !o && setRenaming(null)}
          title="Rename collection"
          label="Name"
          initial={renaming?.name ?? ''}
          confirmLabel="Rename"
          onSubmit={async (name) => {
            if (renaming) await patch.mutateAsync({ id: renaming.id, fields: { name } });
          }}
        />
        <AddSourcesDialog collection={addingTo} onClose={() => setAddingTo(null)} />
        <ImportHost />
        <EmbedHost />
        <TagManagerHost />
      </div>
    </ScreenFrame>
  );
}

function CollectionInspector({
  selected,
  databases,
  onAdd,
  onEmbed,
  onOpen,
  onDelete,
  onDeleteMany,
  patch,
  saving,
}: {
  selected: readonly Collection[];
  onDeleteMany: (c: readonly Collection[]) => void;
  databases: readonly Database[];
  onAdd: (c: Collection) => void;
  onEmbed: (c: Collection) => void;
  onOpen: (c: Collection) => void;
  onDelete: (c: Collection) => void;
  patch: (
    id: string,
    fields: { name?: string; description?: string; tags?: string[] },
  ) => Promise<unknown>;
  saving: boolean;
}) {
  const removeMember = useRemoveCollectionMember();
  const addMembers = useAddCollectionMembers();
  const embedChanges = useEmbedChanges();

  if (selected.length === 0)
    return (
      <EmptyState
        compact
        illustration="tray"
        title="Select a collection"
        description="Its texts and the databases built from it show here."
      />
    );
  if (selected.length > 1)
    return (
      <MultiInspector
        noun="collection"
        items={selected.map((c) => ({ id: c.id, title: c.name, tags: c.tags }))}
        onSaveTags={(id, tags) => patch(id, { tags })}
        projectKind="collection"
        onDelete={() => onDeleteMany(selected)}
      />
    );

  const c = selected[0]!;
  const built = databases.filter((d) => d.collection_id === c.id);
  return (
    <div className="lib-insp" data-testid="inspector-collection" key={c.id}>
      <div>
        <InlineEdit
          label="Name"
          value={c.name}
          textClassName="t-title"
          validate={(v) => (v ? null : 'A collection needs a name')}
          onCommit={(v) => patch(c.id, { name: v })}
        />
        <div style={{ marginTop: 4 }}>
          <InlineEdit
            label="Description"
            value={c.description}
            placeholder="Add a description"
            multiline
            onCommit={(v) => patch(c.id, { description: v })}
          />
        </div>
        <p className="lib-insp__sub">
          {plural(c.member_count, 'text')} · created {relativeTime(c.created_at)}
          {saving ? ' · Saving…' : ''}
        </p>
      </div>
      <div className="lib-insp__actions">
        <Button variant="primary" icon="arrow-right" onClick={() => onOpen(c)}>
          Open in Sources
        </Button>
        <Button
          icon="databases"
          disabledReason={c.member_count === 0 ? 'Add at least one source text first' : undefined}
          onClick={() => onEmbed(c)}
        >
          Embed…
        </Button>
      </div>

      <InspectorSection title="Tags">
        <EditableTags
          label={`Tags of ${c.name}`}
          value={c.tags}
          onChange={(tags) => void attempt(patch(c.id, { tags }), 'Could not save the tags')}
        />
      </InspectorSection>

      <InspectorSection
        title={`Texts (${c.member_count})`}
        action={
          <Button size="sm" variant="ghost" icon="plus" onClick={() => onAdd(c)}>
            Add sources…
          </Button>
        }
      >
        {c.sources.length === 0 ? (
          <p className="t-meta">No source texts yet. Use Add sources.</p>
        ) : (
          <ul className="lib-insp__list" aria-label="Texts in this collection">
            {c.sources.map((s) => (
              <li key={s.id} className="lib-insp__item">
                <span className="lib-grow">
                  <span className="lib-ellipsis" style={{ display: 'block' }}>
                    {s.title}
                  </span>
                  <span className="t-meta lib-ellipsis" style={{ display: 'block' }}>
                    {s.authors.join(', ')}
                  </span>
                </span>
                {s.status !== 'ok' ? <Badge tone="warning">File {s.status}</Badge> : null}
                <IconButton
                  icon="close"
                  size="sm"
                  label={`Remove ${s.title} from this collection`}
                  onClick={() =>
                    void attempt(removeMember.mutateAsync({ id: c.id, sourceId: s.id })).then(
                      (r) => {
                        if (r)
                          toastUndo(`Removed “${s.title}” from the collection`, () =>
                            addMembers.mutateAsync({ id: c.id, sourceIds: [s.id] }),
                          );
                      },
                    )
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </InspectorSection>

      <InspectorSection title="Databases">
        {built.length === 0 ? (
          <p className="t-meta">No database has been built from this collection yet.</p>
        ) : (
          <ul className="lib-insp__list" aria-label="Databases built from this collection">
            {built.map((d) => (
              <li key={d.id} className="lib-insp__item">
                <button
                  type="button"
                  className="lib-link lib-grow lib-ellipsis"
                  onClick={() => navigate(`/databases?focus=${d.id}`)}
                >
                  {d.title}
                </button>
                {dbBadge(d)}
                {d.out_of_date ? (
                  <Button
                    size="sm"
                    onClick={() =>
                      void attempt(
                        embedChanges.mutateAsync(d.id),
                        'Could not embed the changes',
                      ).then((r) => {
                        if (r) {
                          trackJob(r.job.id);
                          toast({ title: 'Embedding the new texts', tone: 'success' });
                        }
                      })
                    }
                  >
                    Embed changes
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </InspectorSection>

      <InspectorSection title="Projects">
        <ProjectMembership kind="collection" itemId={c.id} itemTitle={c.name} />
      </InspectorSection>

      <div className="lib-insp__actions">
        <Button variant="danger" icon="trash" onClick={() => onDelete(c)}>
          Delete
        </Button>
      </div>
    </div>
  );
}

function AddSourcesDialog({
  collection,
  onClose,
}: {
  collection: Collection | null;
  onClose: () => void;
}) {
  const sources = useSources();
  const add = useAddCollectionMembers();
  const [filter, setFilter] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const have = new Set(collection?.sources.map((s) => s.id) ?? []);
  const candidates = (sources.data ?? []).filter(
    (s) => !have.has(s.id) && matchesQuery(filter, s.title, s.authors),
  );
  const close = () => {
    setChosen([]);
    setFilter('');
    onClose();
  };
  return (
    <Dialog
      open={collection !== null}
      onOpenChange={(o) => !o && close()}
      dirty={chosen.length > 0}
      busy={add.isPending}
      title={`Add source texts to “${collection?.name ?? ''}”`}
      footer={
        <>
          <Button
            variant="ghost"
            icon="upload"
            onClick={() => {
              const id = collection?.id;
              close();
              openImport(id ? { collectionId: id } : {});
            }}
          >
            Import from disk…
          </Button>
          <span style={{ flex: 1 }} />
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={add.isPending}
            disabledReason={chosen.length === 0 ? 'Choose at least one source text' : undefined}
            onClick={() => {
              if (!collection) return;
              void attempt(
                add.mutateAsync({ id: collection.id, sourceIds: chosen }),
                'Could not add the texts',
              ).then((r) => {
                if (r) {
                  toast({
                    title: `Added ${plural(chosen.length, 'source text')}`,
                    tone: 'success',
                  });
                  close();
                }
              });
            }}
          >
            Add selected
          </Button>
        </>
      }
    >
      <div className="lib-sheet">
        <SearchField
          size="sm"
          label="Search source texts"
          value={filter}
          onValueChange={setFilter}
          placeholder="Search source texts"
          bindShortcut={false}
        />
        <ul className="lib-pick" aria-label="Source texts to add">
          {candidates.map((s) => (
            <li key={s.id}>
              <label>
                <input
                  type="checkbox"
                  checked={chosen.includes(s.id)}
                  onChange={() =>
                    setChosen((c) =>
                      c.includes(s.id) ? c.filter((x) => x !== s.id) : [...c, s.id],
                    )
                  }
                />
                <span className="lib-grow lib-ellipsis" title={s.title}>
                  {s.title}
                </span>
                <span className="t-meta" title={s.authors.join(', ')}>
                  {s.authors.join(', ')}
                </span>
              </label>
            </li>
          ))}
          {candidates.length === 0 ? (
            <li className="t-meta">
              {(sources.data ?? []).length === have.size
                ? 'Every source text is already in this collection. Import more from disk.'
                : 'No source texts match.'}
            </li>
          ) : null}
        </ul>
      </div>
    </Dialog>
  );
}
