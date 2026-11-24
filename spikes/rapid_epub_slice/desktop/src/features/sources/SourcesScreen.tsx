import { useCallback, useMemo, useState } from 'react';
import {
  Badge,
  Button,
  EmptyState,
  InlineEdit,
  LibraryView,
  StatusBadge,
  toast,
  toastUndo,
} from '../../ui';
import type { Command, HeaderSpec, LibraryItem, MenuAction } from '../../ui';
import {
  useAddCollectionMembers,
  useCollections,
  useDatabases,
  usePatchSource,
  useRemoveCollectionMember,
  useSources,
  useVerifySource,
} from '../../api/queries';
import type { Source } from '../../api/types';
import { navigate, useRoute } from '../../app/router';
import { EmbedHost, openEmbed } from '../embed';
import { PassagePreviewHost, openPassagePreview } from '../passages';
import { dbState } from '../databases/DatabasesScreen';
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
  PromptDialog,
  InspectorSection,
  KeyValue,
  MetadataEditor,
  MultiInspector,
  PathValue,
  attempt,
  saveBulkTags,
  errorText,
  listState,
  NoMatches,
  projectChip,
  useTrashActions,
} from '../library/common';
import { focusChip, useFocusParam } from '../library/focus';
import { matchesQuery, sortBy, useListControls, useSessionState } from '../library/controls';
import {
  countText,
  fileName,
  formatBytes,
  plural,
  relativeTime,
  splitAuthors,
} from '../library/format';
import { focusInspector } from '../library/focus';
import {
  ScreenFrame,
  canReveal,
  revealPath,
  useActiveProject,
  useRouteAction,
  useShellEvent,
} from '../library/shell-adapter';
import { DropZone } from './DropZone';
import { AcceptChangeDialog, AddToCollectionDialog, RelinkDialog } from './dialogs';
import { BulkMetadataDialog } from './BulkMetadataDialog';
import { ImportDetailsSheet } from './ImportDetailsSheet';
import { ImportHost, openImport } from './ImportSheet';

interface SourceItem extends LibraryItem {
  src: Source;
}

export { saveBulkTags };

function statusBadge(s: Source) {
  if (s.status === 'missing') return <StatusBadge tone="danger" label="Missing file" />;
  if (s.status === 'changed') return <StatusBadge tone="warning" label="Changed" />;
  return <StatusBadge tone="success" label="Ready" />;
}

/** The row's Embed slot: Embed… / Embedding… / Embedded. It is always there, so it never covers the author or tags. */
export function embedAction(
  s: Source,
  busyDbs: ReadonlySet<string>,
  onClick: () => void,
): NonNullable<LibraryItem['primaryAction']> {
  if (s.databases.some((d) => busyDbs.has(d.id)))
    return { label: 'Embedding…', icon: 'databases', onClick, persistent: true, busy: true };
  if (s.databases.length) return { label: 'Embedded', icon: 'check', onClick, persistent: true };
  return { label: 'Embed…', icon: 'databases', onClick, persistent: true };
}

export function SourcesScreen() {
  const route = useRoute();
  const collectionFilter = route.query.get('collection') ?? '';
  const sources = useSources();
  const collections = useCollections();
  const databases = useDatabases();
  const active = useActiveProject();
  const ctl = useListControls('sources', 'title');
  const tagFilter = useTagFilter();
  const trash = useTrashActions();
  const patch = usePatchSource();
  const verify = useVerifySource();
  const [attention, setAttention] = useSessionState('sources.attention', false);
  const [rename, setRename] = useState<Source | null>(null);
  const [relink, setRelink] = useState<Source | null>(null);
  const [accept, setAccept] = useState<Source | null>(null);
  const [adding, setAdding] = useState<readonly Source[]>([]);
  const [editing, setEditing] = useState<readonly Source[]>([]);
  const [detailsOpen, setDetailsOpen] = useState(false);

  useShellEvent('import-files', (paths) => openImport({ paths }));
  useRouteAction('import', '/sources', () => openImport());

  const all = useMemo(() => sources.data ?? [], [sources.data]);
  const projectIds = useMemo(() => {
    if (!active.filtering) return null;
    const ids = new Set(active.itemIds('source'));
    for (const cid of active.itemIds('collection'))
      for (const m of (collections.data ?? []).find((c) => c.id === cid)?.sources ?? [])
        ids.add(m.id);
    return ids;
  }, [active, collections.data]);
  const collection = (collections.data ?? []).find((c) => c.id === collectionFilter);
  const { focus, narrow } = useFocusParam(all.map((s) => s.id));

  const visible = useMemo(() => {
    const rows = all.filter(
      (s) =>
        matchesQuery(
          ctl.q,
          s.title,
          s.authors,
          s.tags,
          fileName(s.path),
          Object.values(s.metadata).map(String),
        ) &&
        tagFilter.matches(s.tags) &&
        (!attention || s.status !== 'ok') &&
        (!narrow || !focus || s.id === focus) &&
        (!collectionFilter || s.collections.some((c) => c.id === collectionFilter)) &&
        (!projectIds || projectIds.has(s.id)),
    );
    const key = {
      title: (s: Source) => s.title,
      author: (s: Source) => s.authors[0] ?? '',
      added: (s: Source) => s.imported_at,
      size: (s: Source) => s.size_bytes,
    }[ctl.sort] as (s: Source) => string | number;
    return sortBy(rows, key ?? ((s: Source) => s.title), ctl.dir);
  }, [
    all,
    ctl.q,
    ctl.sort,
    ctl.dir,
    tagFilter,
    attention,
    collectionFilter,
    projectIds,
    focus,
    narrow,
  ]);

  const embed = (list: readonly Source[]) =>
    openEmbed({ subject: 'sources', sourceIds: list.map((s) => s.id) });
  const previewPassages = (s: Source) =>
    openPassagePreview({ sourceIds: [s.id], confirmLabel: 'Save' });

  // Databases still embedding: a source in one of them shows "Embedding…" in its row.
  const busyDbs = useMemo(
    () =>
      new Set((databases.data ?? []).filter((d) => dbState(d) === 'embedding').map((d) => d.id)),
    [databases.data],
  );

  const items = useMemo<SourceItem[]>(
    () =>
      visible.map((s) => {
        const pages = s.metadata['pages'];
        return {
          id: s.id,
          src: s,
          title: s.title,
          subtitle: s.authors.join(', ') || 'Unknown author',
          leading: 'file',
          meta: (
            <span title={s.path}>
              {fileName(s.path)} · {formatBytes(s.size_bytes)}
              {pages ? ` · ${pages} pages` : ''}
            </span>
          ),
          badges: (
            <>
              {statusBadge(s)}
              {s.databases.length ? (
                <Badge>in {plural(s.databases.length, 'database')}</Badge>
              ) : null}
            </>
          ),
          tags: s.tags.length ? <TagChips tags={s.tags} /> : undefined,
          primaryAction: embedAction(s, busyDbs, () => embed([s])),
        };
      }),
    [visible, busyDbs],
  );

  const getActions = useCallback(
    (item: SourceItem, group: readonly SourceItem[]): readonly MenuAction[] => {
      const one = group.length === 1;
      const s = item.src;
      const out: MenuAction[] = [{ id: 'embed', label: 'Embed…', icon: 'databases' }];
      if (one) {
        out.push({ id: 'passages', label: 'Preview passages…', icon: 'eye' });
        out.push({ id: 'rename', label: 'Rename', icon: 'edit', shortcut: 'F2' });
        out.push({
          id: 'reveal',
          label: 'Show in Explorer',
          icon: 'external-link',
          disabledReason: canReveal() ? undefined : 'Only in the desktop app',
        });
      }
      out.push({ id: 'collection', label: 'Add to collection…', icon: 'collections' });
      if (one && s.status !== 'ok') {
        out.push({ id: 'relink', label: 'Relink…', icon: 'link', separatorBefore: true });
        if (s.status === 'changed')
          out.push({ id: 'accept', label: 'Accept change', icon: 'check' });
        out.push({ id: 'verify', label: 'Check again', icon: 'refresh' });
      }
      out.push({ id: 'delete', label: 'Delete', icon: 'trash', shortcut: 'Del', danger: true });
      return out;
    },
    [],
  );

  const onAction = (id: string, group: readonly SourceItem[]) => {
    const list = group.map((g) => g.src);
    const s = list[0];
    if (!s) return;
    switch (id) {
      case 'embed':
        return embed(list);
      case 'passages':
        return previewPassages(s);
      case 'rename':
        return setRename(s);
      case 'reveal':
        return revealPath(s.path);
      case 'collection':
        return setAdding(list);
      case 'relink':
        return setRelink(s);
      case 'accept':
        return setAccept(s);
      case 'verify':
        return void attempt(verify.mutateAsync(s.id), 'Could not check the file').then((r) => {
          if (r)
            toast({
              title: r.status === 'ok' ? 'The file is fine' : `Still ${r.status}`,
              tone: r.status === 'ok' ? 'success' : 'warning',
            });
        });
      case 'delete':
        return void trash.moveToTrash(
          'source',
          list.map((x) => ({ id: x.id, title: x.title })),
          'source text',
        );
      default:
    }
  };

  const filters = [
    {
      id: 'attention',
      label: 'Needs attention',
      active: attention,
      onToggle: () => setAttention((v) => !v),
      count: all.filter((s) => s.status !== 'ok').length,
    },
    ...focusChip(narrow && focus !== '', all.find((s) => s.id === focus)?.title, '/sources'),
    ...(collection
      ? [
          {
            id: 'collection',
            label: `Collection ▸ ${collection.name}`,
            active: true,
            onToggle: () => navigate('/sources'),
          },
        ]
      : []),
    ...projectChip(active.project, true, () => active.setProjectId(null), !active.filtering),
    ...tagFilter.chips,
  ];

  const spec: HeaderSpec = {
    title: 'Sources',
    subtitle: sources.isPending
      ? countText(true, 0, 'source text')
      : visible.length === all.length
        ? plural(all.length, 'source text')
        : `${visible.length} of ${plural(all.length, 'source text')}`,
    search: { value: ctl.q, onChange: ctl.setQ, placeholder: 'Search sources' },
    filters,
    view: { value: ctl.view, onChange: ctl.setView },
    sort: {
      value: ctl.sort,
      direction: ctl.dir,
      options: [
        { value: 'title', label: 'Title' },
        { value: 'author', label: 'Author' },
        { value: 'added', label: 'Date added' },
        { value: 'size', label: 'Size' },
      ],
      onChange: ctl.setSort,
    },
    primary: { label: 'Import', icon: 'upload', onClick: () => openImport(), shortcut: 'Mod+I' },
    extra: (
      <>
        <TagFilter filter={tagFilter} available={tagsUsedBy(all)} />
        <Button
          size="sm"
          variant="ghost"
          icon="upload"
          title="Import details from a CSV file"
          disabledReason={all.length === 0 ? 'Import some sources first' : undefined}
          onClick={() => setDetailsOpen(true)}
        >
          Import details…
        </Button>
      </>
    ),
  };

  const clearFilters = () => {
    ctl.setQ('');
    tagFilter.clear();
    setAttention(false);
    if (collectionFilter) navigate('/sources');
  };

  const commands: Command[] = [
    {
      id: 'sources.embed',
      title: 'Embed texts…',
      section: 'Library',
      icon: 'databases',
      run: () => openEmbed({ allowPick: true }),
    },
    {
      id: 'sources.import-details',
      title: 'Import details from CSV…',
      section: 'Library',
      icon: 'upload',
      run: () => setDetailsOpen(true),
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
      <div className="lib-screen" data-testid="screen-sources">
        <span className="sp-sr-only" data-testid="source-count">
          {all.length}
        </span>
        <LibraryView<SourceItem>
          label="Source texts"
          items={items}
          view={ctl.view}
          state={listState(sources)}
          errorMessage={errorText(sources)}
          onRetry={() => void sources.refetch()}
          splitId="sources"
          stateKey="sources"
          metaWidth={190}
          inspectorLabel="Source details"
          inspectorCollapsed={ctl.collapsed}
          onInspectorCollapsedChange={ctl.setCollapsed}
          getActions={getActions}
          onAction={onAction}
          // Enter and double-click inspect the source (its details open); Embed is the button and the menu item.
          onOpen={() => {
            ctl.setCollapsed(false);
            focusInspector();
          }}
          empty={
            all.length === 0 ? (
              <EmptyState
                illustration="pages"
                title="No source texts yet"
                description="Import EPUB, Word, PDF or plain text files to start your library. Originals are never copied or changed."
              >
                <DropZone />
              </EmptyState>
            ) : (
              <NoMatches
                noun="sources"
                project={active.filtering ? active.project : null}
                filtered={
                  ctl.q !== '' ||
                  tagFilter.selected.length > 0 ||
                  attention ||
                  Boolean(collectionFilter)
                }
                onClear={clearFilters}
              />
            )
          }
          renderInspector={(sel) => (
            <SourceInspector
              selected={sel.map((s) => s.src)}
              onEmbed={embed}
              onAdd={setAdding}
              onEditMetadata={setEditing}
              onRelink={setRelink}
              onAccept={setAccept}
              onDelete={(list) =>
                void trash.moveToTrash(
                  'source',
                  list.map((x) => ({ id: x.id, title: x.title })),
                  'source text',
                )
              }
              onVerify={(s) => onAction('verify', [{ src: s } as SourceItem])}
            />
          )}
        />
        <PromptDialog
          open={rename !== null}
          onOpenChange={(o) => !o && setRename(null)}
          title="Rename source text"
          label="Title"
          initial={rename?.title ?? ''}
          confirmLabel="Rename"
          onSubmit={async (v) => {
            if (rename) await patch.mutateAsync({ id: rename.id, fields: { title: v } });
          }}
        />
        <RelinkDialog source={relink} onClose={() => setRelink(null)} />
        <AcceptChangeDialog source={accept} onClose={() => setAccept(null)} />
        <AddToCollectionDialog sources={adding} onClose={() => setAdding([])} />
        <BulkMetadataDialog sources={editing} all={all} onClose={() => setEditing([])} />
        <ImportDetailsSheet open={detailsOpen} onOpenChange={setDetailsOpen} />
        <ImportHost />
        <EmbedHost />
        <PassagePreviewHost />
        <TagManagerHost />
      </div>
    </ScreenFrame>
  );
}

function SourceInspector({
  selected,
  onEmbed,
  onAdd,
  onEditMetadata,
  onRelink,
  onAccept,
  onDelete,
  onVerify,
}: {
  selected: readonly Source[];
  onEmbed: (s: readonly Source[]) => void;
  onAdd: (s: readonly Source[]) => void;
  onEditMetadata: (s: readonly Source[]) => void;
  onRelink: (s: Source) => void;
  onAccept: (s: Source) => void;
  onDelete: (s: readonly Source[]) => void;
  onVerify: (s: Source) => void;
}) {
  const patch = usePatchSource();
  const removeMember = useRemoveCollectionMember();
  const addMembers = useAddCollectionMembers();

  if (selected.length === 0)
    return (
      <EmptyState
        compact
        illustration="pages"
        title="Select a source"
        description="Its details, file location and collections show here."
      />
    );

  if (selected.length > 1)
    return (
      <MultiInspector
        noun="source text"
        items={selected.map((s) => ({ id: s.id, title: s.title, tags: s.tags }))}
        onSaveTags={(id, tags) => patch.mutateAsync({ id, fields: { tags } })}
        projectKind="source"
        actions={
          <>
            <Button variant="primary" icon="databases" onClick={() => onEmbed(selected)}>
              Embed…
            </Button>
            <Button icon="collections" onClick={() => onAdd(selected)}>
              Add to collection…
            </Button>
            <Button
              icon="edit"
              data-testid="bulk-meta-open"
              onClick={() => onEditMetadata(selected)}
            >
              Edit metadata…
            </Button>
          </>
        }
        onDelete={() => onDelete(selected)}
      />
    );

  const s = selected[0]!;
  const saving = patch.isPending;
  const set = (fields: Parameters<typeof patch.mutateAsync>[0]['fields']) =>
    patch.mutateAsync({ id: s.id, fields });
  return (
    <div className="lib-insp" data-testid="inspector-source" key={s.id}>
      <div>
        <InlineEdit
          label="Title"
          value={s.title}
          textClassName="t-title"
          onCommit={(v) => set({ title: v })}
          validate={(v) => (v ? null : 'A title is needed')}
        />
        <div style={{ marginTop: 4 }}>
          <InlineEdit
            label="Authors"
            value={s.authors.join(', ')}
            placeholder="Add authors, separated by commas"
            onCommit={(v) => set({ authors: splitAuthors(v) })}
          />
        </div>
        <div className="lib-pills" style={{ marginTop: 8 }}>
          {statusBadge(s)}
          <Badge>{s.format.toUpperCase()}</Badge>
          {saving ? <span className="t-meta">Saving…</span> : null}
        </div>
      </div>

      {s.status !== 'ok' ? (
        <div
          className={`lib-banner${s.status === 'missing' ? ' lib-banner--danger' : ''}`}
          data-testid="source-banner"
        >
          <p>
            {s.status === 'missing'
              ? 'The file was not found at its original location. Databases built from it keep working.'
              : 'This file changed since it was imported. Passages already embedded are unchanged.'}
          </p>
          <div className="lib-bar">
            <Button size="sm" icon="link" onClick={() => onRelink(s)}>
              Relink…
            </Button>
            {s.status === 'changed' ? (
              <Button size="sm" onClick={() => onAccept(s)}>
                Accept change
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" icon="refresh" onClick={() => onVerify(s)}>
              Check again
            </Button>
          </div>
        </div>
      ) : null}

      <InspectorSection title="File">
        <dl style={{ margin: 0 }}>
          <KeyValue label="Path">
            <PathValue path={s.path} />
          </KeyValue>
          <KeyValue label="Size">{formatBytes(s.size_bytes)}</KeyValue>
          <KeyValue label="Imported">{relativeTime(s.imported_at)}</KeyValue>
        </dl>
        {s.status === 'ok' ? (
          <div className="lib-bar">
            <Button size="sm" variant="ghost" icon="link" onClick={() => onRelink(s)}>
              Relink…
            </Button>
          </div>
        ) : null}
      </InspectorSection>

      <InspectorSection title="Passages">
        <p className="t-meta">
          {s.has_exclusions
            ? 'Leaves out text you chose. Every database made from this source uses that.'
            : 'Read the passages before they are embedded, and leave out what is not the story.'}
        </p>
        <div className="lib-bar">
          <Button
            size="sm"
            icon="eye"
            data-testid="source-preview-passages"
            onClick={() => openPassagePreview({ sourceIds: [s.id], confirmLabel: 'Save' })}
          >
            Preview passages…
          </Button>
        </div>
      </InspectorSection>

      <InspectorSection title="Tags">
        <EditableTags
          label={`Tags of ${s.title}`}
          value={s.tags}
          onChange={(tags) => void attempt(set({ tags }), 'Could not save the tags')}
        />
      </InspectorSection>

      <InspectorSection title="Metadata">
        <MetadataEditor
          value={s.metadata}
          onChange={(metadata) => void attempt(set({ metadata }), 'Could not save the metadata')}
          label="Metadata (stamped onto every passage when embedded)"
        />
      </InspectorSection>

      <InspectorSection
        title="Collections"
        action={
          <Button size="sm" variant="ghost" icon="plus" onClick={() => onAdd([s])}>
            Add
          </Button>
        }
      >
        {s.collections.length === 0 ? (
          <p className="t-meta">Not in a collection.</p>
        ) : (
          <ul className="lib-insp__list" aria-label="Collections">
            {s.collections.map((c) => (
              <li key={c.id} className="lib-insp__item">
                <button
                  type="button"
                  className="lib-link lib-grow lib-ellipsis"
                  onClick={() => navigate(`/collections?open=${c.id}`)}
                >
                  {c.name}
                </button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Remove from ${c.name}`}
                  onClick={() =>
                    void attempt(removeMember.mutateAsync({ id: c.id, sourceId: s.id })).then(
                      (r) => {
                        if (r)
                          toastUndo(`Removed from “${c.name}”`, () =>
                            addMembers.mutateAsync({ id: c.id, sourceIds: [s.id] }),
                          );
                      },
                    )
                  }
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
      </InspectorSection>

      <InspectorSection title="Databases">
        {s.databases.length === 0 ? (
          <p className="t-meta">Not embedded yet.</p>
        ) : (
          <ul className="lib-insp__list" aria-label="Databases">
            {s.databases.map((d) => (
              <li key={d.id} className="lib-insp__item">
                <button
                  type="button"
                  className="lib-link lib-grow lib-ellipsis"
                  onClick={() => navigate(`/databases?open=${d.id}`)}
                >
                  {d.title}
                </button>
              </li>
            ))}
          </ul>
        )}
      </InspectorSection>

      <InspectorSection title="Projects">
        <ProjectMembership kind="source" itemId={s.id} itemTitle={s.title} />
      </InspectorSection>

      <div className="lib-insp__actions">
        <Button variant="primary" icon="databases" onClick={() => onEmbed([s])}>
          Embed…
        </Button>
        <Button variant="danger" icon="trash" onClick={() => onDelete([s])}>
          Delete
        </Button>
      </div>
    </div>
  );
}
