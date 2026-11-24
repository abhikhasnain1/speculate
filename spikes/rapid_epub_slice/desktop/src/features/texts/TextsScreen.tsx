import { useCallback, useMemo, useState } from 'react';
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  IconButton,
  InlineEdit,
  LibraryView,
  Select,
  toast,
  toastUndo,
} from '../../ui';
import type { Command, HeaderSpec, LibraryItem, MenuAction } from '../../ui';
import {
  useCreateVariant,
  usePatchText,
  usePatchVariant,
  useText,
  useTexts,
} from '../../api/queries';
import { useApi } from '../../api/provider';
import { useRecordRecent } from '../../shell/api';
import { unwrap } from '../../api/client';
import type { TextRow, VariantSummary } from '../../api/types';
import { navigate } from '../../app/router';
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
  MetadataEditor,
  MultiInspector,
  PathValue,
  PromptDialog,
  attempt,
  useBusyGuard,
  downloadText,
  errorText,
  listState,
  NoMatches,
  projectChip,
  useTrashActions,
} from '../library/common';
import { matchesQuery, sortBy, useListControls } from '../library/controls';
import { focusChip, useFocusParam } from '../library/focus';
import { listSubtitle, fileName, plural, relativeTime, splitAuthors } from '../library/format';
import { ScreenFrame, useActiveProject, useRouteAction } from '../library/shell-adapter';
import { NewTextSheet, useNewTextStore } from './NewTextSheet';
import { exportName, toMarkdown } from './export';
import { useZineEndpoints } from '../zines/api';
import { useZineVariantRefs, zinesUsing } from './references';
import { BulkMetadataDialog } from '../sources/BulkMetadataDialog';

interface TextItem extends LibraryItem {
  text: TextRow;
}

export function TextsScreen() {
  const api = useApi();
  const texts = useTexts();
  const active = useActiveProject();
  const ctl = useListControls('texts', 'title');
  const tagFilter = useTagFilter();
  const trash = useTrashActions();
  const recent = useRecordRecent();
  const patch = usePatchText();
  const createVariant = useCreateVariant();
  const newText = useNewTextStore();
  const zineApi = useZineEndpoints();
  useRouteAction('new', '/texts', () => newText.open({}));
  const [renaming, setRenaming] = useState<TextRow | null>(null);
  const [editing, setEditing] = useState<readonly TextRow[]>([]);

  const all = useMemo(() => texts.data ?? [], [texts.data]);
  const projectIds = active.filtering ? active.itemIds('text') : null;
  const { focus, narrow } = useFocusParam(all.map((t) => t.id));

  const visible = useMemo(() => {
    const rows = all.filter(
      (t) =>
        matchesQuery(
          ctl.q,
          t.title,
          t.authors,
          t.tags,
          t.origin_path ?? '',
          Object.values(t.metadata).map(String),
        ) &&
        tagFilter.matches(t.tags) &&
        (!narrow || !focus || t.id === focus) &&
        (!projectIds || projectIds.has(t.id)),
    );
    const key = {
      title: (t: TextRow) => t.title,
      author: (t: TextRow) => t.authors[0] ?? '',
      created: (t: TextRow) => t.created_at,
      variants: (t: TextRow) => t.variant_count ?? 0,
      length: (t: TextRow) => t.length,
    }[ctl.sort] as (t: TextRow) => string | number;
    return sortBy(rows, key ?? ((t: TextRow) => t.title), ctl.dir);
  }, [all, ctl.q, ctl.sort, ctl.dir, tagFilter, focus, narrow, projectIds]);

  const open = (t: TextRow) => {
    recent.mutate({ kind: 'text', id: t.id });
    navigate(`/compose/${t.id}`);
  };

  const items = useMemo<TextItem[]>(
    () =>
      visible.map((t) => {
        const n = t.variant_count ?? 0;
        return {
          id: t.id,
          text: t,
          title: t.title,
          subtitle: t.authors.join(', ') || 'Unknown author',
          leading: 'texts',
          meta: <span>{relativeTime(t.created_at)}</span>,
          badges: (
            <>
              {n === 0 ? (
                <Badge>Original</Badge>
              ) : (
                <Badge tone="accent">{plural(n, 'variant')}</Badge>
              )}
              <Badge title={t.origin_path ?? 'Created in Speculate'}>
                {t.origin_path ? fileName(t.origin_path) : 'Created here'}
              </Badge>
            </>
          ),
          tags: t.tags.length ? <TagChips tags={t.tags} /> : undefined,
          primaryAction: {
            label: 'Open',
            icon: 'arrow-right',
            onClick: () => open(t),
            persistent: true,
          },
        };
      }),
    [visible],
  );

  // Every PDF export makes a variant and a zine, so a second click while one runs must not make another.
  const pdfGuard = useBusyGuard();
  /** PDF goes through the print service: the text becomes a one-composition reader zine, and the export dialog opens. */
  const exportPdf = (t: TextRow) => pdfGuard.run(() => makePdfZine(t));
  const makePdfZine = async (t: TextRow) => {
    const detail = await attempt(
      api.getText(t.id).then((x) => unwrap(x).text),
      'Could not export',
    );
    if (!detail) return;
    let variantId = detail.variants[0]?.id;
    if (!variantId) {
      const v = await attempt(
        createVariant.mutateAsync({ textId: t.id, body: {} }),
        'Could not export',
      );
      if (!v) return;
      variantId = v.id;
    }
    const made = await attempt(
      (async () => {
        const z = await zineApi.create({
          title: t.title,
          format: 'reader',
          page_size: 'A5',
          version: 2,
        });
        const zine = unwrap(z).zine;
        unwrap(
          await zineApi.addPage(zine.id, {
            expected_revision: zine.revision,
            layout: 'composition',
            index: 0,
            replace: true,
            params: { variant_id: variantId },
          }),
        );
        return zine.id;
      })(),
      'Could not export',
    );
    if (made) navigate(`/zines/${made}?export=1`);
  };

  const exportOriginal = async (t: TextRow, kind: 'txt' | 'md' | 'pdf') => {
    if (kind === 'pdf') {
      await exportPdf(t);
      return;
    }
    const r = await attempt(
      api.getText(t.id).then((x) => unwrap(x).text),
      'Could not export',
    );
    if (!r) return;
    downloadText(
      exportName(t.title, kind),
      kind === 'md' ? toMarkdown(t.title, t.authors, r.original_text) : r.original_text,
      kind === 'md' ? 'text/markdown' : 'text/plain',
    );
  };

  const getActions = useCallback(
    (_item: TextItem, group: readonly TextItem[]): readonly MenuAction[] =>
      group.length > 1
        ? [{ id: 'delete', label: 'Delete', icon: 'trash', shortcut: 'Del', danger: true }]
        : [
            { id: 'open', label: 'Open in Compose', icon: 'arrow-right', shortcut: 'Enter' },
            { id: 'rename', label: 'Rename', icon: 'edit', shortcut: 'F2' },
            { id: 'variant', label: 'New variant', icon: 'plus' },
            { id: 'txt', label: 'Export as TXT', icon: 'download', separatorBefore: true },
            { id: 'md', label: 'Export as Markdown', icon: 'download' },
            {
              id: 'pdf',
              label: 'Export as PDF',
              icon: 'download',
            },
            { id: 'delete', label: 'Delete', icon: 'trash', shortcut: 'Del', danger: true },
          ],
    [],
  );

  const onAction = (id: string, group: readonly TextItem[]) => {
    const t = group[0]?.text;
    if (!t) return;
    if (id === 'open') open(t);
    else if (id === 'rename') setRenaming(t);
    else if (id === 'variant')
      void attempt(
        createVariant.mutateAsync({ textId: t.id, body: {} }),
        'Could not create a variant',
      ).then((v) => v && toast({ title: `Created “${v.name}”`, tone: 'success' }));
    else if (id === 'txt' || id === 'md' || id === 'pdf') void exportOriginal(t, id);
    else if (id === 'delete')
      void trash.moveToTrash(
        'text',
        group.map((g) => ({ id: g.text.id, title: g.text.title })),
        'text',
      );
  };

  const spec: HeaderSpec = {
    title: 'Texts',
    subtitle: listSubtitle(
      texts.isPending,
      all.length,
      'text',
      ' you can edit. Originals stay untouched.',
      visible.length,
    ),
    search: { value: ctl.q, onChange: ctl.setQ, placeholder: 'Search texts' },
    filters: [
      ...focusChip(narrow && focus !== '', all.find((t) => t.id === focus)?.title, '/texts'),
      ...projectChip(active.project, true, () => active.setProjectId(null), !active.filtering),
      ...tagFilter.chips,
    ],
    view: { value: ctl.view, onChange: ctl.setView },
    sort: {
      value: ctl.sort,
      direction: ctl.dir,
      options: [
        { value: 'title', label: 'Title' },
        { value: 'author', label: 'Author' },
        { value: 'created', label: 'Date added' },
        { value: 'variants', label: 'Variants' },
        { value: 'length', label: 'Length' },
      ],
      onChange: ctl.setSort,
    },
    primary: { label: 'New text', icon: 'plus', onClick: () => newText.open({}) },
    extra: <TagFilter filter={tagFilter} available={tagsUsedBy(all)} />,
  };

  const commands: Command[] = [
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
      <div className="lib-screen" data-testid="screen-texts">
        <LibraryView<TextItem>
          label="Texts"
          items={items}
          view={ctl.view}
          state={listState(texts)}
          errorMessage={errorText(texts)}
          onRetry={() => void texts.refetch()}
          splitId="texts"
          stateKey="texts"
          inspectorLabel="Text details"
          inspectorCollapsed={ctl.collapsed}
          onInspectorCollapsedChange={ctl.setCollapsed}
          getActions={getActions}
          getBulkActions={() => [{ id: 'delete', label: 'Delete', icon: 'trash', danger: true }]}
          onAction={onAction}
          onOpen={open as never}
          renderExpanded={(item) =>
            (item.text.variant_count ?? 0) > 0 ? <ExpandedVariants text={item.text} /> : null
          }
          empty={
            all.length === 0 ? (
              <EmptyState
                illustration="pages"
                title="No texts yet"
                description="Paste or type something, or start from a file. Texts are what you compose on; the originals stay as they were."
                actions={
                  <>
                    <Button variant="primary" icon="plus" onClick={() => newText.open({})}>
                      New text
                    </Button>
                  </>
                }
              />
            ) : (
              <NoMatches
                noun="texts"
                project={active.filtering ? active.project : null}
                filtered={ctl.q !== '' || tagFilter.selected.length > 0 || narrow}
                onClear={() => {
                  ctl.setQ('');
                  tagFilter.clear();
                  if (focus) navigate('/texts');
                }}
              />
            )
          }
          renderInspector={(sel) => (
            <TextInspector
              selected={sel.map((s) => s.text)}
              onOpen={open}
              onDelete={(t) =>
                void trash.moveToTrash('text', [{ id: t.id, title: t.title }], 'text')
              }
              patch={(id, fields) => patch.mutateAsync({ id, fields })}
              onDeleteMany={(list) =>
                void trash.moveToTrash(
                  'text',
                  list.map((x) => ({ id: x.id, title: x.title })),
                  'text',
                )
              }
              saving={patch.isPending}
              onExport={exportOriginal}
              exporting={pdfGuard.busy}
              onEditMetadata={setEditing}
            />
          )}
        />
        <PromptDialog
          open={renaming !== null}
          onOpenChange={(o) => !o && setRenaming(null)}
          title="Rename text"
          label="Title"
          initial={renaming?.title ?? ''}
          confirmLabel="Rename"
          onSubmit={async (title) => {
            if (renaming) await patch.mutateAsync({ id: renaming.id, fields: { title } });
          }}
        />
        <BulkMetadataDialog
          sources={editing}
          all={all}
          noun="text"
          things="texts"
          save={(id, metadata) => patch.mutateAsync({ id, fields: { metadata } })}
          onClose={() => setEditing([])}
        />
        <NewTextSheet />
        <TagManagerHost />
      </div>
    </ScreenFrame>
  );
}

/** The variants of one text, shown under its row. */
function ExpandedVariants({ text }: { text: TextRow }) {
  const detail = useText(text.id);
  const variants = detail.data?.variants ?? [];
  if (detail.isLoading) return <p className="t-meta">Loading variants…</p>;
  return (
    <ul className="lib-variants" aria-label={`Variants of ${text.title}`}>
      {variants.map((v) => (
        <li key={v.id} className="lib-variants__item" data-testid={`row-variant-${v.id}`}>
          <span className="lib-variants__name">{v.name}</span>
          <span className="t-meta">{relativeTime(v.updated_at ?? text.created_at)}</span>
          <Button
            size="sm"
            variant="ghost"
            icon="arrow-right"
            onClick={() => navigate(`/compose/${text.id}?variant=${v.id}`)}
          >
            Open {v.name}
          </Button>
        </li>
      ))}
    </ul>
  );
}

function VariantRow({ v, textId }: { v: VariantSummary; textId: string }) {
  const api = useApi();
  const patchVariant = usePatchVariant();
  const createVariant = useCreateVariant();
  const trash = useTrashActions();
  const [confirmRevert, setConfirmRevert] = useState(false);

  const revert = async () => {
    const r = await attempt(
      api.client
        .request<unknown>('POST', `/v2/variants/${v.id}/revert`, { expected_revision: v.revision })
        .then(unwrap),
      'Could not revert',
    );
    if (r !== null) {
      toastUndo(`Reverted “${v.name}” to the original`, async () => {
        unwrap(await api.undoVariant(v.id));
      });
    }
  };
  return (
    <li className="lib-insp__item" data-testid={`variant-${v.id}`}>
      <span className="lib-grow">
        <InlineEdit
          label={`Name of ${v.name}`}
          value={v.name}
          onCommit={(name) => patchVariant.mutateAsync({ id: v.id, fields: { name } })}
          validate={(n) => (n ? null : 'A variant needs a name')}
        />
        <span className="t-meta lib-ellipsis" style={{ display: 'block' }}>
          {v.group_name ? `Group: ${v.group_name}` : 'No paragraph group yet'} ·{' '}
          {plural(v.change_count, 'change')} · {relativeTime(v.updated_at)}
        </span>
      </span>
      <IconButton
        icon="arrow-right"
        size="sm"
        label={`Open ${v.name} in Compose`}
        onClick={() => navigate(`/compose/${textId}?variant=${v.id}`)}
      />
      <IconButton
        icon="copy"
        size="sm"
        label={`Duplicate ${v.name}`}
        onClick={() =>
          void attempt(
            createVariant.mutateAsync({
              textId,
              body: { name: `${v.name} copy`, parent_variant_id: v.id, group_id: v.group_id },
            }),
            'Could not duplicate',
          )
        }
      />
      <IconButton
        icon="undo"
        size="sm"
        label={`Revert ${v.name} to the original`}
        disabledReason={v.change_count === 0 ? 'Nothing to revert yet' : undefined}
        onClick={() => setConfirmRevert(true)}
      />
      <IconButton
        icon="trash"
        size="sm"
        label={`Delete ${v.name}`}
        onClick={() => void trash.moveToTrash('variant', [{ id: v.id, title: v.name }], 'variant')}
      />
      <ConfirmDialog
        open={confirmRevert}
        onOpenChange={setConfirmRevert}
        title={`Revert “${v.name}” to the original?`}
        description="All edits in this variant are replaced by the original text in one step. You can undo it right after."
        confirmLabel="Revert"
        onConfirm={() => void revert()}
      />
    </li>
  );
}

function TextInspector({
  selected,
  onOpen,
  onDelete,
  onDeleteMany,
  patch,
  saving,
  onExport,
  exporting,
  onEditMetadata,
}: {
  selected: readonly TextRow[];
  onEditMetadata: (t: readonly TextRow[]) => void;
  onDeleteMany: (t: readonly TextRow[]) => void;
  onOpen: (t: TextRow) => void;
  onDelete: (t: TextRow) => void;
  patch: (
    id: string,
    fields: {
      title?: string;
      authors?: string[];
      tags?: string[];
      metadata?: Record<string, unknown>;
    },
  ) => Promise<unknown>;
  saving: boolean;
  onExport: (t: TextRow, kind: 'txt' | 'md' | 'pdf') => Promise<void>;
  /** A PDF export is running. */
  exporting: boolean;
}) {
  const row = selected.length === 1 ? selected[0] : undefined;
  const detail = useText(row?.id);
  const refs = useZineVariantRefs(Boolean(row));
  const zines = useMemo(
    () => zinesUsing(refs.data, new Set((detail.data?.variants ?? []).map((v) => v.id))),
    [refs.data, detail.data],
  );
  const createVariant = useCreateVariant();

  if (selected.length === 0)
    return (
      <EmptyState
        compact
        illustration="pages"
        title="Select a text"
        description="Its variants and exports show here."
      />
    );
  if (selected.length > 1)
    return (
      <MultiInspector
        noun="text"
        items={selected.map((t) => ({ id: t.id, title: t.title, tags: t.tags }))}
        onSaveTags={(id, tags) => patch(id, { tags })}
        projectKind="text"
        actions={
          <Button icon="edit" data-testid="bulk-meta-open" onClick={() => onEditMetadata(selected)}>
            Edit metadata…
          </Button>
        }
        onDelete={() => onDeleteMany(selected)}
      />
    );
  const t = row!;
  const variants = detail.data?.variants ?? [];
  return (
    <div className="lib-insp" data-testid="inspector-text" key={t.id}>
      <div>
        <InlineEdit
          label="Title"
          value={t.title}
          textClassName="t-title"
          validate={(v) => (v ? null : 'A text needs a title')}
          onCommit={(v) => patch(t.id, { title: v })}
        />
        <div style={{ marginTop: 4 }}>
          <InlineEdit
            label="Authors"
            value={t.authors.join(', ')}
            placeholder="Add authors, separated by commas"
            onCommit={(v) => patch(t.id, { authors: splitAuthors(v) })}
          />
        </div>
        <p className="lib-insp__sub">
          {plural(t.length, 'character')} ·{' '}
          {plural(detail.data?.pages.length ?? t.page_breaks.length + 1, 'page')}
          {saving ? ' · Saving…' : ''}
        </p>
      </div>
      <div className="lib-insp__actions">
        <Button variant="primary" icon="arrow-right" onClick={() => onOpen(t)}>
          Open in Compose
        </Button>
      </div>

      <InspectorSection title="Origin">
        <dl style={{ margin: 0 }}>
          <KeyValue label="Source">
            {t.origin_path ? <PathValue path={t.origin_path} /> : 'Created in Speculate'}
          </KeyValue>
          <KeyValue label="Added">{relativeTime(t.created_at)}</KeyValue>
        </dl>
      </InspectorSection>

      <InspectorSection
        title={`Variants (${variants.length})`}
        action={
          <Button
            size="sm"
            variant="ghost"
            icon="plus"
            onClick={() =>
              void attempt(
                createVariant.mutateAsync({ textId: t.id, body: {} }),
                'Could not create a variant',
              )
            }
          >
            New variant
          </Button>
        }
      >
        <ul className="lib-insp__list" aria-label="Variants">
          <li className="lib-insp__item">
            <span className="lib-grow">
              Original
              <span className="t-meta" style={{ display: 'block' }}>
                Read-only
              </span>
            </span>
            <IconButton
              icon="arrow-right"
              size="sm"
              label="Open the original in Compose"
              onClick={() => onOpen(t)}
            />
          </li>
          {variants.map((v) => (
            <VariantRow key={v.id} v={v} textId={t.id} />
          ))}
        </ul>
        {detail.isLoading ? <p className="t-meta">Loading variants…</p> : null}
        {variants.length === 0 && !detail.isLoading ? (
          <p className="t-meta">No variants yet. Open the text and press Compose to start one.</p>
        ) : null}
      </InspectorSection>

      <InspectorSection title="Tags">
        <EditableTags
          label={`Tags of ${t.title}`}
          value={t.tags}
          onChange={(tags) => void attempt(patch(t.id, { tags }), 'Could not save the tags')}
        />
      </InspectorSection>

      <InspectorSection title="Metadata">
        <MetadataEditor
          value={t.metadata}
          onChange={(metadata) =>
            void attempt(patch(t.id, { metadata }), 'Could not save the metadata')
          }
        />
      </InspectorSection>

      <InspectorSection title="Projects">
        <ProjectMembership kind="text" itemId={t.id} itemTitle={t.title} />
      </InspectorSection>

      {zines.length > 0 ? (
        <InspectorSection title="Zines">
          <ul className="lib-insp__list" aria-label="Zines using this text">
            {zines.map((z) => (
              <li key={z.id} className="lib-insp__item">
                <button
                  type="button"
                  className="lib-link lib-grow lib-ellipsis"
                  onClick={() => navigate(`/zines/${z.id}`)}
                >
                  {z.title}
                </button>
              </li>
            ))}
          </ul>
        </InspectorSection>
      ) : null}

      <InspectorSection title="Export">
        <div className="lib-bar">
          <Button size="sm" icon="download" onClick={() => void onExport(t, 'txt')}>
            TXT
          </Button>
          <Button size="sm" icon="download" onClick={() => void onExport(t, 'md')}>
            Markdown
          </Button>
          <Button
            size="sm"
            icon="download"
            loading={exporting}
            onClick={() => void onExport(t, 'pdf')}
          >
            PDF
          </Button>
        </div>
        <p className="t-meta">
          PDF makes a reader zine from this text (a new zine and a variant if it has none) and opens
          its export dialog.
        </p>
      </InspectorSection>

      <div className="lib-insp__actions">
        <Button variant="danger" icon="trash" onClick={() => onDelete(t)}>
          Delete
        </Button>
      </div>
    </div>
  );
}

export { Select };
