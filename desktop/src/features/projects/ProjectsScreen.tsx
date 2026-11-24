import { useCallback, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  Icon,
  IconButton,
  InlineEdit,
  LibraryView,
  TagInput,
  toast,
  toastUndo,
} from '../../ui';
import type { Command, HeaderSpec, IconName, LibraryItem, MenuAction } from '../../ui';
import {
  useAddProjectItem,
  useCreateProject,
  usePatchProject,
  useProjects,
  useRemoveProjectItem,
} from '../../api/queries';
import type { Project, ProjectItem, ProjectItemKind } from '../../api/types';
import { navigate } from '../../app/router';
import {
  EditableTags,
  TagChips,
  TagFilter,
  TagManagerHost,
  openTagManager,
  tagsUsedBy,
  useTagFilter,
  useTagRegistry,
} from '../tags';
import {
  InspectorSection,
  MultiInspector,
  NoMatches,
  PromptDialog,
  useBusyGuard,
  attempt,
  errorText,
  listState,
  useTrashActions,
} from '../library/common';
import { matchesQuery, sortBy, useListControls } from '../library/controls';
import { focusChip, useFocusParam } from '../library/focus';
import { listSubtitle, plural, relativeTime } from '../library/format';
import { ScreenFrame, useActiveProject, useRouteAction } from '../library/shell-adapter';
import { ExportProjectDialog } from './ExportProjectDialog';
import { ImportProjectDialog } from './ImportProjectDialog';
import { canChooseArchive, chooseImportPath } from './archiveApi';

interface ProjectRow extends LibraryItem {
  project: Project;
}

const KIND_ICON: Record<ProjectItemKind, IconName> = {
  source: 'file',
  collection: 'collections',
  db: 'databases',
  text: 'texts',
  variant: 'texts',
  group: 'layers',
  zine: 'zines',
};

/** Inspector sections, in order. Only the ones with content render. */
export const PROJECT_SECTIONS: readonly { title: string; kinds: readonly ProjectItemKind[] }[] = [
  { title: 'Sources', kinds: ['source'] },
  { title: 'Collections', kinds: ['collection'] },
  { title: 'Databases', kinds: ['db'] },
  { title: 'Texts', kinds: ['text', 'variant'] },
  { title: 'Paragraph groups', kinds: ['group'] },
  { title: 'Zines', kinds: ['zine'] },
];

export interface ProjectCounts {
  sources: number;
  texts: number;
  groups: number;
  zines: number;
}

/** Pure: what a project holds, by the kinds people think in (items in Trash or missing are not counted). */
export function projectCounts(p: Project): ProjectCounts {
  const live = p.items.filter((i) => !i.trashed && !i.missing);
  const n = (...kinds: ProjectItemKind[]) => live.filter((i) => kinds.includes(i.item_kind)).length;
  return {
    sources: n('source'),
    texts: n('text', 'variant'),
    groups: n('group'),
    zines: n('zine'),
  };
}

export function countsLine(c: ProjectCounts): string {
  return [
    plural(c.sources, 'source'),
    plural(c.texts, 'text'),
    plural(c.groups, 'group'),
    plural(c.zines, 'zine'),
  ].join(' · ');
}

/** The same, for a row: only what is there ("2 sources · 1 text"), or "Empty". */
export function countsBrief(c: ProjectCounts): string {
  const parts = [
    c.sources ? plural(c.sources, 'source') : '',
    c.texts ? plural(c.texts, 'text') : '',
    c.groups ? plural(c.groups, 'group') : '',
    c.zines ? plural(c.zines, 'zine') : '',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Empty';
}

export function Mosaic({ items }: { items: readonly ProjectItem[] }) {
  const tiles = items.slice(0, 4);
  return (
    <span className="lib-mosaic" aria-hidden="true">
      {[0, 1, 2, 3].map((i) => {
        const it = tiles[i];
        return (
          <span key={i}>
            {it ? (
              <Icon name={KIND_ICON[it.item_kind]} size={16} />
            ) : i === 0 ? (
              <Icon name="projects" size={16} />
            ) : null}
          </span>
        );
      })}
    </span>
  );
}

function linkFor(it: ProjectItem): string | null {
  if (it.missing || it.trashed) return null;
  switch (it.item_kind) {
    case 'source':
      return `/sources?focus=${it.item_id}`;
    case 'collection':
      return `/collections?focus=${it.item_id}`;
    case 'db':
      return `/observe/${it.item_id}`;
    case 'text':
      return `/texts?focus=${it.item_id}`;
    case 'zine':
      return `/zines/${it.item_id}`;
    case 'group':
      return `/groups?focus=${it.item_id}`;
    default:
      return null;
  }
}

export function ProjectsScreen() {
  const projects = useProjects();
  const active = useActiveProject();
  const activeId = active.projectId;
  const ctl = useListControls('projects', 'updated', 'desc', 'grid');
  const view = ctl.view;
  const tagFilter = useTagFilter();
  const trash = useTrashActions();
  const patch = usePatchProject();
  const [creating, setCreating] = useState(false);
  useRouteAction('new', '/projects', () => setCreating(true));
  const [renaming, setRenaming] = useState<Project | null>(null);
  const [exporting, setExporting] = useState<Project | null>(null);
  const [importPath, setImportPath] = useState<string | null>(null);
  const importing = useBusyGuard();
  const startImport = () =>
    void importing.run(async () => {
      const chosen = await chooseImportPath();
      if (chosen) setImportPath(chosen);
    });
  useRouteAction('import', '/projects', startImport);

  const all = useMemo(() => projects.data ?? [], [projects.data]);
  const { focus, narrow } = useFocusParam(all.map((p) => p.id));

  const visible = useMemo(() => {
    const rows = all.filter(
      (p) =>
        matchesQuery(
          ctl.q,
          p.name,
          p.description,
          p.tags,
          p.items.map((i) => i.name ?? ''),
        ) &&
        tagFilter.matches(p.tags) &&
        (!narrow || !focus || p.id === focus),
    );
    const key = {
      updated: (p: Project) =>
        p.items.reduce((m, i) => (i.added_at > m ? i.added_at : m), p.created_at),
      name: (p: Project) => p.name,
      created: (p: Project) => p.created_at,
      items: (p: Project) => p.items.length,
    }[ctl.sort] as (p: Project) => string | number;
    return sortBy(rows, key ?? ((p: Project) => p.name), ctl.dir);
  }, [all, ctl.q, ctl.sort, ctl.dir, tagFilter, focus, narrow]);

  const items = useMemo<ProjectRow[]>(
    () =>
      visible.map((p) => {
        const isActive = activeId === p.id;
        return {
          id: p.id,
          project: p,
          title: p.name,
          subtitle: p.description || 'No description yet',
          leading: <Mosaic items={p.items} />,
          meta: <span title={countsLine(projectCounts(p))}>{countsBrief(projectCounts(p))}</span>,
          badges: <>{isActive ? <Badge tone="accent">Active</Badge> : null}</>,
          tags: p.tags.length ? <TagChips tags={p.tags} /> : undefined,
          primaryAction: {
            label: 'Set as active project',
            icon: 'check',
            onClick: () => makeActive(p),
            disabledReason: isActive ? 'This is the active project' : undefined,
          },
        };
      }),
    [visible, active],
  );

  function makeActive(p: Project) {
    active.setProjectId(p.id);
    toast({
      title: `“${p.name}” is the active project`,
      description: 'Library screens now filter to it.',
      tone: 'success',
    });
  }

  const getActions = useCallback(
    (item: ProjectRow, group: readonly ProjectRow[]): readonly MenuAction[] =>
      group.length > 1
        ? [{ id: 'delete', label: 'Delete', icon: 'trash', shortcut: 'Del', danger: true }]
        : [
            activeId === item.project.id
              ? { id: 'inactive', label: 'Show whole library', icon: 'close' }
              : { id: 'active', label: 'Set as active project', icon: 'check', shortcut: 'Enter' },
            { id: 'rename', label: 'Rename', icon: 'edit', shortcut: 'F2' },
            { id: 'export', label: 'Export project…', icon: 'download' },
            { id: 'delete', label: 'Delete', icon: 'trash', shortcut: 'Del', danger: true },
          ],
    [active],
  );

  const onAction = (id: string, group: readonly ProjectRow[]) => {
    const p = group[0]?.project;
    if (!p) return;
    if (id === 'active') makeActive(p);
    else if (id === 'inactive') active.setProjectId(null);
    else if (id === 'rename') setRenaming(p);
    else if (id === 'export') setExporting(p);
    else if (id === 'delete')
      void trash.moveToTrash(
        'project',
        group.map((g) => ({ id: g.project.id, title: g.project.name })),
        'project',
        () => {
          if (group.some((g) => g.project.id === activeId)) active.setProjectId(null);
        },
      );
  };

  const spec: HeaderSpec = {
    title: 'Projects',
    subtitle: listSubtitle(
      projects.isPending,
      all.length,
      'project',
      '. Gather what belongs to one line of work.',
      visible.length,
    ),
    search: { value: ctl.q, onChange: ctl.setQ, placeholder: 'Search projects' },
    filters: [
      ...focusChip(narrow && focus !== '', all.find((p) => p.id === focus)?.name, '/projects'),
      ...tagFilter.chips,
    ],
    view: { value: view, onChange: ctl.setView },
    sort: {
      value: ctl.sort,
      direction: ctl.dir,
      options: [
        { value: 'updated', label: 'Last updated' },
        { value: 'name', label: 'Name' },
        { value: 'created', label: 'Date created' },
        { value: 'items', label: 'Items' },
      ],
      onChange: ctl.setSort,
    },
    primary: { label: 'New project', icon: 'plus', onClick: () => setCreating(true) },
    extra: (
      <>
        {active.project ? (
          <span className="lib-activeproject" data-testid="active-project">
            <Icon name="check" size={16} />
            <span className="lib-activeproject__text">
              Active project: <strong>{active.project.name}</strong>
            </span>
            <Button size="sm" variant="ghost" onClick={() => active.setProjectId(null)}>
              Show whole library
            </Button>
          </span>
        ) : null}
        <Button
          size="sm"
          icon="upload"
          loading={importing.busy}
          disabledReason={canChooseArchive() ? undefined : 'Importing needs the desktop app.'}
          onClick={startImport}
        >
          Import project…
        </Button>
        <TagFilter filter={tagFilter} available={tagsUsedBy(all)} />
      </>
    ),
  };

  const commands: Command[] = [
    {
      id: 'projects.new',
      title: 'New project…',
      section: 'Library',
      icon: 'plus',
      run: () => setCreating(true),
    },
    ...(active.project
      ? [
          {
            id: 'projects.export',
            title: `Export “${active.project.name}”…`,
            section: 'Library',
            icon: 'download' as const,
            keywords: ['save', 'share', 'send', 'speculate file'],
            run: () => setExporting(active.project),
          } satisfies Command,
        ]
      : []),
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
      <div className="lib-screen" data-testid="screen-projects">
        <LibraryView<ProjectRow>
          className="lib-projects"
          label="Projects"
          items={items}
          view={view}
          state={listState(projects)}
          errorMessage={errorText(projects)}
          onRetry={() => void projects.refetch()}
          splitId="projects"
          stateKey="projects"
          rowHeight={60}
          inspectorLabel="Project details"
          inspectorCollapsed={ctl.collapsed}
          onInspectorCollapsedChange={ctl.setCollapsed}
          getActions={getActions}
          getBulkActions={() => [{ id: 'delete', label: 'Delete', icon: 'trash', danger: true }]}
          onAction={onAction}
          onOpen={(i) => makeActive(i.project)}
          empty={
            all.length === 0 ? (
              <EmptyState
                illustration="tray"
                title="No projects yet"
                description="Projects are optional. They gather library items for one line of work, and filter the library when active."
                actions={
                  <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
                    New project
                  </Button>
                }
              />
            ) : (
              <NoMatches
                noun="projects"
                project={null}
                filtered
                onClear={() => {
                  ctl.setQ('');
                  tagFilter.clear();
                  if (focus) navigate('/projects');
                }}
              />
            )
          }
          renderInspector={(sel) => (
            <ProjectInspector
              selected={sel.map((s) => s.project)}
              active={activeId ?? null}
              onActive={makeActive}
              onExport={setExporting}
              onInactive={() => active.setProjectId(null)}
              onDelete={(p) =>
                void trash.moveToTrash('project', [{ id: p.id, title: p.name }], 'project', () => {
                  if (p.id === activeId) active.setProjectId(null);
                })
              }
              patch={(id, fields) => patch.mutateAsync({ id, fields })}
              saving={patch.isPending}
              onDeleteMany={(list) =>
                void trash.moveToTrash(
                  'project',
                  list.map((p) => ({ id: p.id, title: p.name })),
                  'project',
                  () => {
                    if (list.some((p) => p.id === activeId)) active.setProjectId(null);
                  },
                )
              }
            />
          )}
        />
        <NewProjectDialog open={creating} onOpenChange={setCreating} />
        <ExportProjectDialog project={exporting} onClose={() => setExporting(null)} />
        <ImportProjectDialog path={importPath} onClose={() => setImportPath(null)} />
        <PromptDialog
          open={renaming !== null}
          onOpenChange={(o) => !o && setRenaming(null)}
          title="Rename project"
          label="Name"
          initial={renaming?.name ?? ''}
          confirmLabel="Rename"
          onSubmit={async (name) => {
            if (!renaming) return;
            await patch.mutateAsync({ id: renaming.id, fields: { name } });
            if (activeId === renaming.id) void 0;
          }}
        />
        <TagManagerHost />
      </div>
    </ScreenFrame>
  );
}

function NewProjectDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const active = useActiveProject();
  const create = useCreateProject();
  const registry = useTagRegistry();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const { busy, run } = useBusyGuard();
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!name.trim()) {
      setError('A project needs a name.');
      return;
    }
    await run(async () => {
      try {
        const p = await create.mutateAsync({ name: name.trim(), description, tags });
        active.setProjectId(p.id);
        toast({
          title: `Created “${p.name}”`,
          description:
            'It is the active project. It is empty, so your whole library still shows. Select items and choose Add all to project.',
          tone: 'success',
        });
        setName('');
        setDescription('');
        setTags([]);
        setError(null);
        onOpenChange(false);
      } catch (err) {
        setError((err as Error).message);
      }
    });
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      dirty={name !== '' || description !== '' || tags.length > 0}
      busy={busy}
      title="New project"
      description="A project gathers sources, databases, texts and zines. It becomes the active project."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            Create project
          </Button>
        </>
      }
    >
      <form className="lib-sheet" onSubmit={(e) => void submit(e)}>
        <div className="lib-field">
          <label className="t-label" htmlFor="np-name">
            Name
          </label>
          <input
            id="np-name"
            className="lib-input lib-input--lg"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Project name"
            aria-invalid={error ? true : undefined}
          />
        </div>
        <div className="lib-field">
          <label className="t-label" htmlFor="np-desc">
            Description
          </label>
          <input
            id="np-desc"
            className="lib-input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Optional"
          />
        </div>
        <div className="lib-field">
          <span className="t-label">Tags</span>
          <TagInput
            value={tags.map((t) => registry.toData(t))}
            onChange={(next) => setTags(next.map((t) => t.label))}
            suggestions={registry.data}
            onCreate={(l) => registry.toData(l)}
            label="Project tags"
          />
        </div>
        {error ? (
          <p className="lib-error" role="alert">
            {error}
          </p>
        ) : null}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

function ProjectInspector({
  selected,
  active,
  onActive,
  onExport,
  onInactive,
  onDelete,
  onDeleteMany,
  patch,
  saving,
}: {
  selected: readonly Project[];
  onDeleteMany: (p: readonly Project[]) => void;
  active: string | null;
  onActive: (p: Project) => void;
  onExport: (p: Project) => void;
  onInactive: () => void;
  onDelete: (p: Project) => void;
  patch: (
    id: string,
    fields: { name?: string; description?: string; tags?: string[] },
  ) => Promise<unknown>;
  saving: boolean;
}) {
  const add = useAddProjectItem();
  const remove = useRemoveProjectItem();
  if (selected.length === 0)
    return (
      <EmptyState
        compact
        illustration="tray"
        title="Select a project"
        description="What it gathers shows here."
      />
    );
  if (selected.length > 1)
    return (
      <MultiInspector
        noun="project"
        items={selected.map((p) => ({ id: p.id, title: p.name, tags: p.tags }))}
        onSaveTags={(id, tags) => patch(id, { tags })}
        onDelete={() => onDeleteMany(selected)}
      />
    );
  const p = selected[0]!;
  const isActive = active === p.id;
  const detach = (it: ProjectItem) =>
    void attempt(
      remove.mutateAsync({ projectId: p.id, kind: it.item_kind, itemId: it.item_id }),
      'Could not detach',
    ).then((r) => {
      if (r)
        toastUndo(`Detached “${it.name ?? 'item'}” from the project`, () =>
          add.mutateAsync({ projectId: p.id, kind: it.item_kind, itemId: it.item_id }),
        );
    });
  return (
    <div className="lib-insp" data-testid="inspector-project" key={p.id}>
      <div>
        <InlineEdit
          label="Name"
          value={p.name}
          textClassName="t-title"
          validate={(v) => (v ? null : 'A project needs a name')}
          onCommit={async (v) => {
            await patch(p.id, { name: v });
            if (isActive) void 0;
          }}
        />
        <div style={{ marginTop: 4 }}>
          <InlineEdit
            label="Description"
            value={p.description}
            placeholder="Add a description"
            multiline
            onCommit={(v) => patch(p.id, { description: v })}
          />
        </div>
        <p className="lib-insp__sub" data-testid="project-counts">
          {countsLine(projectCounts(p))}
        </p>
        <p className="lib-insp__sub">
          Created {relativeTime(p.created_at)}
          {saving ? ' · Saving…' : ''}
        </p>
      </div>
      <div className="lib-insp__actions">
        {isActive ? (
          <Button icon="close" onClick={onInactive}>
            Show whole library
          </Button>
        ) : (
          <Button variant="primary" icon="check" onClick={() => onActive(p)}>
            Set as active project
          </Button>
        )}
        <Button icon="download" onClick={() => onExport(p)}>
          Export…
        </Button>
      </div>
      <InspectorSection title="Tags">
        <EditableTags
          label={`Tags of ${p.name}`}
          value={p.tags}
          onChange={(tags) => void attempt(patch(p.id, { tags }), 'Could not save the tags')}
        />
      </InspectorSection>
      {p.items.length === 0 ? (
        <InspectorSection title="Contents">
          <p className="t-meta">This project is empty. Add items from their screens.</p>
          <div className="lib-bar">
            <Button size="sm" onClick={() => navigate('/texts')}>
              Add texts
            </Button>
            <Button size="sm" onClick={() => navigate('/groups')}>
              Add groups
            </Button>
            <Button size="sm" onClick={() => navigate('/sources')}>
              Add sources
            </Button>
            <Button size="sm" onClick={() => navigate('/databases')}>
              Choose a database
            </Button>
          </div>
        </InspectorSection>
      ) : null}
      {PROJECT_SECTIONS.map((sec) => {
        const mine = p.items.filter((i) => sec.kinds.includes(i.item_kind));
        if (mine.length === 0) return null;
        return (
          <InspectorSection key={sec.title} title={`${sec.title} (${mine.length})`}>
            <ul className="lib-insp__list" aria-label={sec.title}>
              {mine.map((it) => {
                const link = linkFor(it);
                return (
                  <li key={`${it.item_kind}:${it.item_id}`} className="lib-insp__item">
                    <Icon name={KIND_ICON[it.item_kind]} size={16} />
                    {link ? (
                      <button
                        type="button"
                        className="lib-link lib-grow lib-ellipsis"
                        onClick={() => navigate(link)}
                      >
                        {it.name ?? it.item_id}
                      </button>
                    ) : (
                      <span className="lib-grow lib-ellipsis">{it.name ?? it.item_id}</span>
                    )}
                    {it.trashed ? <Badge tone="warning">In Trash</Badge> : null}
                    {it.missing ? <Badge tone="danger">Missing</Badge> : null}
                    <IconButton
                      icon="close"
                      size="sm"
                      label={`Detach ${it.name ?? it.item_id} from this project`}
                      onClick={() => detach(it)}
                    />
                  </li>
                );
              })}
            </ul>
          </InspectorSection>
        );
      })}
      <div className="lib-insp__actions">
        <Button variant="danger" icon="trash" onClick={() => onDelete(p)}>
          Delete
        </Button>
      </div>
    </div>
  );
}
