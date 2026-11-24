// The zine library: cover thumbnails drawn by the page renderer, Draft / Exported badges, plain-language sizes and the
// new-zine flow (creates a v2 freeform zine).
import { useCallback, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, EmptyState, InlineEdit, LibraryView, toast } from '../../../ui';
import type { Command, HeaderSpec, LibraryItem, MenuAction } from '../../../ui';
import { qk } from '../../../api/queries/keys';
import { navigate } from '../../../app/router';
import {
  InspectorSection,
  MultiInspector,
  NoMatches,
  errorText,
  projectChip,
  listState,
  useTrashActions,
} from '../../library/common';
import { matchesQuery, sortBy, useListControls } from '../../library/controls';
import { listSubtitle, relativeTime } from '../../library/format';
import { ScreenFrame, useActiveProject, useRouteAction } from '../../library/shell-adapter';
import { useZineEndpoints, useZineExports, useZineList } from '../api';
import { formatLabel, plainSize } from '../model';
import type { ZineV2 } from '../model';
import { RISO_CATALOGUE } from '../riso';
import { useDuplicateZine } from './useDuplicateZine';
import { NewZineDialog } from './NewZineDialog';
import { ZineCover } from './ZineCover';
import { ZineGrid } from './ZineGrid';
import { StatusBadge } from './StatusBadge';
import { AddToZine } from './AddToZine';
import { AddZineToProject } from './AddZineToProject';
import { ProjectMembership } from '../../projects/ProjectMembership';
import './zines-lib.css';

/** What each export actually was, as the engine recorded it. */
const EXPORT_KIND: Record<string, string> = {
  reader: 'Reader PDF',
  imposed: 'Booklet sheet',
  separations: 'Riso separations',
};

interface ZineRow extends LibraryItem {
  zine: ZineV2;
}

/** The inspector with nothing chosen: the same illustrated empty state as the other screens. */
function NoZineSelected() {
  return (
    <EmptyState
      compact
      illustration="pages"
      title="No zine selected"
      description="Pick a zine to see its cover, size and exports."
    />
  );
}

function ZineInspector({
  zine,
  onOpen,
  onExport,
  onRename,
}: {
  zine: ZineV2;
  onOpen: () => void;
  onExport: () => void;
  onRename: (patch: { title?: string; description?: string }) => Promise<void>;
}) {
  const exports = useZineExports(zine.id);
  return (
    <div className="zlib-inspector" data-testid="zine-inspector">
      <div className="zlib-inspector__cover">
        <ZineCover zine={zine} height={220} />
      </div>
      <InlineEdit
        value={zine.title}
        label="Title"
        onCommit={(title) => onRename({ title })}
        textClassName="t-title"
      />
      <InlineEdit
        value={zine.description}
        label="Description"
        placeholder="Add a description"
        multiline
        onCommit={(description) => onRename({ description })}
      />
      <div className="zlib-inspector__actions">
        <Button variant="primary" icon="edit" onClick={onOpen}>
          Open
        </Button>
        <Button variant="secondary" icon="download" onClick={onExport}>
          Export
        </Button>
      </div>
      <InspectorSection title="Details">
        <dl className="lib-facts">
          <dt>Format</dt>
          <dd>{formatLabel(zine.format)}</dd>
          <dt>Size</dt>
          <dd>{plainSize(zine)}</dd>
          <dt>Status</dt>
          <dd>
            <StatusBadge zine={zine} />
          </dd>
          <dt>Updated</dt>
          <dd>{relativeTime(zine.updated_at)}</dd>
          {zine.riso.enabled ? (
            <>
              <dt>Riso inks</dt>
              <dd>
                {zine.riso.inks
                  .map((i) => RISO_CATALOGUE.find((c) => c.id === i)?.name ?? i)
                  .join(', ')}
              </dd>
            </>
          ) : null}
        </dl>
      </InspectorSection>
      <InspectorSection title="Projects">
        <ProjectMembership kind="zine" itemId={zine.id} itemTitle={zine.title} />
      </InspectorSection>
      {(exports.data ?? []).length > 0 ? (
        <InspectorSection title="Exports">
          <ul className="zlib-exports">
            {(exports.data ?? []).slice(0, 5).map((e) => (
              <li key={e.id}>
                <span>
                  {EXPORT_KIND[e.kind] ?? 'PDF'}
                  {e.paper ? ` · ${e.paper}` : ''}
                </span>
                <small>{relativeTime(e.created_at)}</small>
                {window.speculate ? (
                  <button
                    type="button"
                    className="studio-link"
                    onClick={() => void window.speculate?.showInFolder(e.path)}
                  >
                    Show in Explorer
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </InspectorSection>
      ) : null}
    </div>
  );
}

export function ZinesScreen() {
  const list = useZineList();
  const ctl = useListControls('zines', 'updated', 'desc', 'grid');
  const active = useActiveProject();
  const trash = useTrashActions();
  const ep = useZineEndpoints();
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [projectFor, setProjectFor] = useState<ZineV2 | null>(null);
  useRouteAction('new', '/zines', () => setCreating(true));

  const all = useMemo(
    () => active.filter(list.data ?? [], 'zine', (z) => z.id),
    [list.data, active],
  );
  const visible = useMemo(() => {
    const rows = all.filter((z) => matchesQuery(ctl.q, z.title, z.description));
    const key = {
      updated: (z: ZineV2) => z.updated_at,
      title: (z: ZineV2) => z.title,
      created: (z: ZineV2) => z.created_at,
      pages: (z: ZineV2) => z.page_count,
    }[ctl.sort] as (z: ZineV2) => string | number;
    return sortBy(rows, key ?? ((z: ZineV2) => z.title), ctl.dir);
  }, [all, ctl.q, ctl.sort, ctl.dir]);

  const open = useCallback((z: ZineV2) => navigate(`/zines/${z.id}`), []);
  const exportIt = useCallback((z: ZineV2) => navigate(`/zines/${z.id}?export=1`), []);

  const items = useMemo<ZineRow[]>(
    () =>
      visible.map((z) => ({
        id: z.id,
        zine: z,
        title: z.title,
        subtitle: plainSize(z),
        leading: <ZineCover zine={z} height={44} />,
        meta: <span>{relativeTime(z.updated_at)}</span>,
        badges: <StatusBadge zine={z} />,
        primaryAction: { label: 'Open', icon: 'edit', onClick: () => open(z) },
      })),
    [visible, open],
  );

  const getActions = useCallback(
    (_item: ZineRow, group: readonly ZineRow[]): readonly MenuAction[] =>
      group.length > 1
        ? [{ id: 'delete', label: 'Delete', icon: 'trash', shortcut: 'Del', danger: true }]
        : [
            { id: 'open', label: 'Open', icon: 'edit', shortcut: 'Enter' },
            { id: 'export', label: 'Export…', icon: 'download' },
            { id: 'duplicate', label: 'Duplicate', icon: 'copy' },
            { id: 'project', label: 'Add to project…', icon: 'plus' },
            { id: 'delete', label: 'Delete', icon: 'trash', shortcut: 'Del', danger: true },
          ],
    [],
  );

  const duplicate = useDuplicateZine();

  const onAction = (id: string, group: readonly ZineRow[]) => {
    const z = group[0]?.zine;
    if (!z) return;
    if (id === 'open') open(z);
    else if (id === 'export') exportIt(z);
    else if (id === 'duplicate') void duplicate(z);
    else if (id === 'project') setProjectFor(z);
    else if (id === 'delete')
      void trash.moveToTrash(
        'zine',
        group.map((g) => ({ id: g.zine.id, title: g.zine.title })),
        'zine',
      );
  };

  const rename = async (z: ZineV2, patch: { title?: string; description?: string }) => {
    const r = await ep.patch(z.id, { expected_revision: z.revision, ...patch });
    if (!r.ok) {
      toast({ tone: 'danger', title: 'Could not save', description: r.error.message });
      return;
    }
    await qc.invalidateQueries({ queryKey: qk.zines.all });
  };

  const spec: HeaderSpec = {
    title: 'Zines',
    subtitle: listSubtitle(
      list.isPending,
      all.length,
      'zine',
      '. Fold-and-cut booklets and reader PDFs.',
    ),
    search: { value: ctl.q, onChange: ctl.setQ, placeholder: 'Search zines' },
    filters: projectChip(active.project, true, () => active.setProjectId(null), !active.filtering),
    view: { value: ctl.view, onChange: ctl.setView },
    sort: {
      value: ctl.sort,
      direction: ctl.dir,
      options: [
        { value: 'updated', label: 'Last updated' },
        { value: 'title', label: 'Title' },
        { value: 'created', label: 'Date created' },
        { value: 'pages', label: 'Pages' },
      ],
      onChange: ctl.setSort,
    },
    primary: {
      label: 'New zine',
      icon: 'plus',
      onClick: () => setCreating(true),
    },
  };
  const commands: Command[] = [
    {
      id: 'zines.new',
      title: 'New zine…',
      section: 'Zines',
      icon: 'plus',
      run: () => setCreating(true),
    },
  ];

  return (
    <ScreenFrame header={spec} commands={commands}>
      <div className="lib-screen" data-testid="screen-zines">
        {ctl.view === 'grid' && visible.length > 0 && !list.isError ? (
          <ZineGrid
            zines={visible}
            getActions={(z) => getActions({ zine: z } as ZineRow, [{ zine: z } as ZineRow])}
            onAction={(id, z) => onAction(id, [{ zine: z } as ZineRow])}
            onOpen={open}
            inspector={(z) =>
              z ? (
                <ZineInspector
                  zine={z}
                  onOpen={() => open(z)}
                  onExport={() => exportIt(z)}
                  onRename={(p) => rename(z, p)}
                />
              ) : (
                <NoZineSelected />
              )
            }
          />
        ) : (
          <LibraryView<ZineRow>
            className="lib-zines"
            label="Zines"
            items={items}
            view={ctl.view}
            state={listState(list)}
            errorMessage={errorText(list)}
            onRetry={() => void list.refetch()}
            splitId="zines"
            stateKey="zines"
            rowHeight={64}
            inspectorLabel="Zine details"
            inspectorCollapsed={ctl.collapsed}
            onInspectorCollapsedChange={ctl.setCollapsed}
            getActions={getActions}
            getBulkActions={() => [{ id: 'delete', label: 'Delete', icon: 'trash', danger: true }]}
            onAction={onAction}
            onOpen={(i) => open(i.zine)}
            empty={
              (list.data ?? []).length === 0 ? (
                <EmptyState
                  illustration="tray"
                  title="No zines yet"
                  description="Start with an 8-page mini zine: one sheet, one cut, no glue. Lay out your compositions and pictures freely."
                  actions={
                    <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
                      Start a new zine
                    </Button>
                  }
                />
              ) : (
                <NoMatches
                  noun="zines"
                  project={active.filtering ? active.project : null}
                  filtered={ctl.q !== ''}
                  onClear={() => ctl.setQ('')}
                />
              )
            }
            renderInspector={(sel) =>
              sel.length > 1 ? (
                <MultiInspector
                  noun="zine"
                  items={sel.map((r) => ({ id: r.id, title: r.title }))}
                  projectKind="zine"
                  onDelete={() =>
                    void trash.moveToTrash(
                      'zine',
                      sel.map((r) => ({ id: r.zine.id, title: r.zine.title })),
                      'zine',
                    )
                  }
                />
              ) : sel[0] ? (
                <ZineInspector
                  zine={sel[0].zine}
                  onOpen={() => open(sel[0]!.zine)}
                  onExport={() => exportIt(sel[0]!.zine)}
                  onRename={(p) => rename(sel[0]!.zine, p)}
                />
              ) : (
                <NoZineSelected />
              )
            }
          />
        )}
        <AddToZine />
        <AddZineToProject zine={projectFor} onClose={() => setProjectFor(null)} />
        <NewZineDialog
          open={creating}
          onOpenChange={setCreating}
          onCreated={(id) => navigate(`/zines/${id}`)}
        />
      </div>
    </ScreenFrame>
  );
}
