// The zine studio: canvas, tools, context toolbar, inspector / layers / riso panel, pages strip, previews and export.
import { useEffect, useMemo, useState } from 'react';
import { IconButton, Skeleton, ErrorState, Badge, toast } from '../../../ui';
import type { Command } from '../../../ui';
import { ScreenFrame, useShellEvent } from '../../../shell';
import { navigate, useRoute } from '../../../app/router';
import { useZineDetail, useZineEndpoints } from '../api';
import { plainSize } from '../model';
import { selectedFrames, useDoc, useView } from '../store';
import type { PanelTab } from '../store';
import { act, hasCopiedFrames } from './actions';
import { useAutosave, flushSave, keepMine, reloadLatest } from './autosave';
import { Canvas } from './Canvas';
import { CoachMarks } from './CoachMarks';
import { ContextToolbar } from './ContextToolbar';
import { ExportDialog } from './ExportDialog';
import { useFreshZine } from './freshness';
import { GhostActions } from './GhostActions';
import { LayoutConfirm } from './LayoutConfirm';
import { useAddPictures } from './images';
import { dropTargetNow } from './PictureFill';
import { Inspector } from './Inspector';
import { Layers } from './Layers';
import { PagesStrip } from './PagesStrip';
import { PrintPreview } from './PrintPreview';
import { RisoPanel } from './RisoPanel';
import { ToolPalette } from './ToolPalette';
import { TBtn, Divider } from './ui';
import { copySelectionStyle, pasteSelectionStyle } from './quickMenu';
import { free, framesOpen, hasFrames, hasSelection, idle, overlayOpen, typing } from './scope';
import { useStudioClipboard } from './clipboard';
import { PX_PER_MM } from './overlays';
import './studio.css';

const TABS: { id: PanelTab; label: string }[] = [
  { id: 'inspector', label: 'Inspector' },
  { id: 'layers', label: 'Layers' },
  { id: 'riso', label: 'Inks' },
];

function SaveIndicator() {
  const state = useDoc((s) => s.saveState);
  const err = useDoc((s) => s.saveError);
  const ep = useZineEndpoints();
  const [resolving, setResolving] = useState(false);
  /** The two ways out of "Changed elsewhere". Autosave carries on after either one. */
  const resolve = async (how: 'reload' | 'keep') => {
    const id = useDoc.getState().zine?.id;
    if (!id) return;
    setResolving(true);
    try {
      await (how === 'reload' ? reloadLatest(ep, id) : keepMine(ep, id));
    } catch (e) {
      toast({
        tone: 'danger',
        title: how === 'reload' ? 'Could not reload the zine' : 'Could not keep your changes',
        description: e instanceof Error ? e.message : undefined,
      });
    } finally {
      setResolving(false);
    }
  };
  const label = {
    saved: 'Saved',
    dirty: 'Unsaved changes',
    saving: 'Saving…',
    error: 'Could not save',
    conflict: 'Changed elsewhere',
  }[state];
  const tone =
    state === 'saved'
      ? 'success'
      : state === 'error' || state === 'conflict'
        ? 'danger'
        : 'neutral';
  return (
    <span
      className="studio-save"
      data-testid="save-state"
      data-state={state}
      role="status"
      title={err ?? undefined}
    >
      <Badge tone={tone}>{label}</Badge>
      {state === 'error' ? (
        <button type="button" className="studio-link" onClick={() => void flushSave()}>
          Retry
        </button>
      ) : null}
      {state === 'conflict' ? (
        <>
          <button
            type="button"
            className="studio-link"
            disabled={resolving}
            title="Throw away your changes and open the latest saved copy."
            onClick={() => void resolve('reload')}
          >
            Reload latest
          </button>
          <button
            type="button"
            className="studio-link"
            disabled={resolving}
            title="Save what is on screen as the newest version."
            onClick={() => void resolve('keep')}
          >
            Keep mine
          </button>
        </>
      ) : null}
    </span>
  );
}

function useStudioCommands(onExport: () => void): Command[] {
  const pageW = useDoc((s) => s.zine?.finished_size_mm?.w_mm ?? 100);
  const pageMm = pageW;
  const addPictures = useAddPictures();
  return useMemo<Command[]>(() => {
    const px = 1 / (pageMm * PX_PER_MM);
    const has = hasSelection;
    const anywhere = hasFrames;
    /** Tab only walks the frames while the canvas (or nothing) has focus; elsewhere it is ordinary navigation. */
    const onCanvas = () => {
      const el = document.activeElement as HTMLElement | null;
      return free() && (!el || el === document.body || !!el.closest('.studio-canvas'));
    };
    const c = (
      id: string,
      title: string,
      shortcut: string | undefined,
      run: () => void,
      when?: () => boolean,
      keywords?: string[],
    ): Command => ({
      id: `zines.${id}`,
      title,
      section: 'Zine studio',
      shortcut,
      run,
      when,
      keywords,
    });
    const nudge = (dx: number, dy: number, k: number) => () => act.nudge(dx * px * k, dy * px * k);
    return [
      c('undo', 'Undo', 'Mod+Z', () => act.undo(), idle),
      c('redo', 'Redo', 'Mod+Shift+Z', () => act.redo(), idle),
      c('redo-y', 'Redo', 'Mod+Y', () => act.redo(), idle),
      c('delete', 'Delete selection', 'Delete', () => act.remove(), anywhere),
      c('backspace', 'Delete selection', 'Backspace', () => act.remove(), anywhere),
      c('left', 'Nudge left', 'ArrowLeft', nudge(-1, 0, 1), has),
      c('right', 'Nudge right', 'ArrowRight', nudge(1, 0, 1), has),
      c('up', 'Nudge up', 'ArrowUp', nudge(0, -1, 1), has),
      c('down', 'Nudge down', 'ArrowDown', nudge(0, 1, 1), has),
      c('sleft', 'Nudge left by 10', 'Shift+ArrowLeft', nudge(-1, 0, 10), has),
      c('sright', 'Nudge right by 10', 'Shift+ArrowRight', nudge(1, 0, 10), has),
      c('sup', 'Nudge up by 10', 'Shift+ArrowUp', nudge(0, -1, 10), has),
      c('sdown', 'Nudge down by 10', 'Shift+ArrowDown', nudge(0, 1, 10), has),
      c('duplicate', 'Duplicate', 'Mod+D', () => act.duplicate(), anywhere),
      // Cut, copy and paste are bound through the page's clipboard events (clipboard.ts), so they carry no chord here:
      // a chord would swallow the key before the system clipboard sees it. These entries serve the palette.
      c('cut', 'Cut frames', undefined, () => void act.cut(), anywhere),
      c('copy', 'Copy frames', undefined, () => void act.copyFrames(), anywhere),
      c(
        'paste',
        'Paste frames',
        undefined,
        () => void act.pasteFrames(),
        () => framesOpen() && hasCopiedFrames(),
      ),
      c('group', 'Group', 'Mod+G', () => act.group(), anywhere),
      c('ungroup', 'Ungroup', 'Mod+Shift+G', () => act.ungroup(), anywhere),
      c('forward', 'Bring forward', 'Mod+]', () => act.reorder('forward'), anywhere),
      c('backward', 'Send backward', 'Mod+[', () => act.reorder('backward'), anywhere),
      c('front', 'Bring to front', 'Mod+Shift+}', () => act.reorder('front'), anywhere),
      c('back', 'Send to back', 'Mod+Shift+{', () => act.reorder('back'), anywhere),
      c(
        'lock',
        'Lock or unlock',
        'Mod+L',
        () => act.lock(!selectedFrames(useDoc.getState()).every((f) => f.locked)),
        anywhere,
      ),
      c('hide', 'Hide selection', 'Mod+Shift+H', () => act.hide(true), anywhere),
      c('copy-style', 'Copy style', 'Mod+Alt+C', copySelectionStyle, anywhere),
      c('paste-style', 'Paste style', 'Mod+Alt+V', pasteSelectionStyle, anywhere),
      c('select-all', 'Select all on page', 'Mod+A', () => act.selectAll(), framesOpen),
      c('next-frame', 'Select next frame', 'Tab', () => act.cycle(1), onCanvas),
      c('prev-frame', 'Select previous frame', 'Shift+Tab', () => act.cycle(-1), onCanvas),
      c(
        'deselect',
        'Deselect',
        'Escape',
        () => {
          const v = useView.getState();
          if (v.cropId || v.editingId) v.set({ cropId: null, editingId: null });
          else if (v.previewMode !== 'none') v.set({ previewMode: 'none' });
          else if (v.tool !== 'select') v.set({ tool: 'select' });
          else useDoc.getState().select([]);
        },
        () => !typing() && !overlayOpen(),
      ),
      c(
        'enter',
        'Edit text, crop or choose picture',
        'Enter',
        () => {
          const f = selectedFrames(useDoc.getState())[0];
          if (!f) return;
          if (f.locked) return;
          if (f.type === 'text') useView.getState().set({ editingId: f.id });
          if (f.type === 'image' && f.asset_id) useView.getState().set({ cropId: f.id });
          else if (f.type === 'image') void addPictures(undefined, { frameId: f.id });
        },
        () => has() && onCanvas(),
      ),
      c('tool-select', 'Select tool', 'V', () => act.tool('select'), free),
      c('tool-text', 'Text tool', 'T', () => act.tool('text'), free),
      c('tool-comp', 'Composition tool', 'C', () => act.tool('composition'), free),
      c('tool-context', 'Paragraph group tool', 'P', () => act.tool('context'), free),
      c('tool-comp-context', 'Context tool', 'X', () => act.tool('comp_context'), free),
      c('tool-image', 'Picture tool', 'I', () => act.tool('image'), free),
      c('tool-shape', 'Shape tool', 'R', () => act.tool('shape'), free),
      c('tool-hand', 'Hand tool', 'H', () => act.tool('hand'), free),
      c(
        'rulers',
        'Show or hide rulers',
        'Mod+R',
        () => useView.getState().set({ rulers: !useView.getState().rulers }),
        () => true,
      ),
      c(
        'riso-preview',
        'Riso preview',
        'Alt+R',
        () => {
          const v = useView.getState();
          if (useDoc.getState().zine?.riso.enabled)
            v.set({ previewMode: v.previewMode === 'riso' ? 'none' : 'riso' });
        },
        () => !!useDoc.getState().zine?.riso.enabled,
        ['risograph', 'overprint'],
      ),
      c(
        'print-preview',
        'Print preview',
        'Mod+Alt+P',
        () => {
          const v = useView.getState();
          v.set({ previewMode: v.previewMode === 'print' ? 'none' : 'print' });
        },
        () => true,
        ['fold', 'imposition'],
      ),
      c('export', 'Export…', 'Mod+Shift+E', onExport, () => true, ['pdf', 'print']),
      c(
        'prev-page',
        'Previous page',
        'PageUp',
        () => useDoc.getState().setPage(useDoc.getState().pageIndex - 1),
        idle,
      ),
      c(
        'next-page',
        'Next page',
        'PageDown',
        () => useDoc.getState().setPage(useDoc.getState().pageIndex + 1),
        idle,
      ),
    ];
  }, [pageMm, onExport, addPictures]);
}

/** Ctrl+0 fits, Ctrl+1 is 100 %, Ctrl+= (or Ctrl++) zooms in and Ctrl+- out; the shell binds Mod+1 for navigation, so this runs first. */
function useZoomKeys() {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      // Shift is only part of the "+" key; with any other key it is a different shortcut.
      if (e.shiftKey && e.key !== '+') return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (useView.getState().previewMode === 'print') return;
      if (e.key === '0') window.dispatchEvent(new Event('zine:fit'));
      else if (e.key === '1') window.dispatchEvent(new Event('zine:zoom100'));
      else if (e.key === '=' || e.key === '+') window.dispatchEvent(new Event('zine:zoomin'));
      else if (e.key === '-' || e.key === '_') window.dispatchEvent(new Event('zine:zoomout'));
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  }, []);
}

/**
 * Leaving a field hands the keyboard back to the frames: Escape, or Enter in a number box, ends the edit and the focus
 * leaves the box, so the next Ctrl+Z undoes the change on the page and not the typing in the box. (While the cursor is
 * still in the box, Ctrl+Z, X, C, V and A belong to the box.)
 */
function useLeaveFieldKeys() {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' && e.key !== 'Enter') return;
      const t = e.target as HTMLElement | null;
      if (!t || t.tagName !== 'INPUT' || t.closest('[role="dialog"], .ProseMirror')) return;
      const input = t as HTMLInputElement;
      const numeric = input.type === 'number' || ['numeric', 'decimal'].includes(input.inputMode);
      if (e.key === 'Enter' && !numeric) return;
      // After the field's own handler has committed or cancelled.
      window.setTimeout(() => {
        if (document.activeElement === input) input.blur();
      }, 0);
    };
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  }, []);
}

export function StudioScreen({ id }: { id: string }) {
  const q = useZineDetail(id);
  const loaded = useDoc((s) => s.zine?.id === id);
  const zine = useDoc((s) => s.zine);
  const [exportOpen, setExportOpen] = useState(false);
  const route = useRoute();
  const wantsExport = route.query.get('export') === '1';
  const tab = useView((s) => s.tab);
  const panelOpen = useView((s) => s.panelOpen);
  const previewMode = useView((s) => s.previewMode);
  const undoable = useDoc((s) => s.undoStack.length > 0);
  const redoable = useDoc((s) => s.redoStack.length > 0);
  const ep = useZineEndpoints();
  const addPictures = useAddPictures();
  useAutosave();
  useZoomKeys();
  useStudioClipboard();
  useLeaveFieldKeys();
  const commands = useStudioCommands(() => setExportOpen(true));
  useShellEvent('add-images', (paths) => void addPictures(paths, dropTargetNow()));

  useFreshZine(q.data);
  // `#/zines/:id?export=1` (Export in the library) opens the export dialog once the zine has loaded.
  useEffect(() => {
    if (wantsExport && loaded) {
      setExportOpen(true);
      navigate(`/zines/${id}`);
    }
  }, [wantsExport, loaded, id]);
  // On a small window the side panel starts folded away, so the page keeps its room; the header button opens it.
  useEffect(() => {
    if (window.innerWidth < 1100) useView.getState().set({ panelOpen: false });
  }, [id]);
  useEffect(
    () => () => {
      useView
        .getState()
        .set({ editingId: null, cropId: null, previewMode: 'none', paper: null, risoDraft: null });
    },
    [],
  );

  if (q.isError)
    return (
      <ScreenFrame header={{ title: 'Zine' }} studio>
        <ErrorState
          title="This zine could not be opened"
          message={(q.error as Error).message}
          onRetry={() => void q.refetch()}
        />
      </ScreenFrame>
    );
  if (!loaded || !zine)
    return (
      <ScreenFrame header={{ title: 'Zine' }} studio>
        <div className="studio-loading" aria-busy="true">
          <Skeleton />
        </div>
      </ScreenFrame>
    );

  const rename = async (title: string) => {
    await flushSave();
    const z = useDoc.getState().zine!;
    const r = await ep.patch(z.id, { expected_revision: z.revision, title });
    if (r.ok)
      useDoc.getState().setMeta({ title: r.data.zine.title, revision: r.data.zine.revision });
  };

  return (
    <ScreenFrame
      studio
      documentName={zine.title}
      commands={commands}
      header={{
        title: zine.title,
        subtitle: plainSize({ ...zine, page_count: useDoc.getState().pages.length }),
        primary: {
          label: 'Export',
          icon: 'download',
          onClick: () => setExportOpen(true),
          variant: 'accent',
          shortcut: 'Mod+Shift+E',
        },
        extra: (
          <div className="studio-headx" data-no-select="">
            <SaveIndicator />
            <IconButton
              icon="undo"
              label="Undo"
              shortcut="Mod+Z"
              size="sm"
              disabledReason={undoable ? undefined : 'Nothing to undo.'}
              onClick={() => act.undo()}
            />
            <IconButton
              icon="redo"
              label="Redo"
              shortcut="Mod+Shift+Z"
              size="sm"
              disabledReason={redoable ? undefined : 'Nothing to redo.'}
              onClick={() => act.redo()}
            />
            <Divider />
            <TBtn
              label="Rulers"
              shortcut="Mod+R"
              local="ruler"
              pressed={useView.getState().rulers}
              onClick={() => useView.getState().set({ rulers: !useView.getState().rulers })}
            />
            <TBtn
              label="Print preview"
              shortcut="Mod+Alt+P"
              local="print"
              pressed={previewMode === 'print'}
              onClick={() =>
                useView.getState().set({ previewMode: previewMode === 'print' ? 'none' : 'print' })
              }
            />
            <TBtn
              label="Riso preview"
              shortcut="Alt+R"
              local="riso"
              pressed={previewMode === 'riso'}
              disabledReason={
                zine.riso.enabled ? undefined : 'Turn on Print with Riso in the Inks panel first.'
              }
              onClick={() =>
                useView.getState().set({ previewMode: previewMode === 'riso' ? 'none' : 'riso' })
              }
            />
            <TBtn
              label={panelOpen ? 'Hide side panel' : 'Show side panel'}
              local="inspector"
              pressed={panelOpen}
              onClick={() => useView.getState().set({ panelOpen: !panelOpen })}
            />
          </div>
        ),
      }}
    >
      <div className="studio" data-testid="studio" data-riso={zine.riso.enabled ? 'on' : 'off'}>
        <div className="studio-body">
          <div className="studio-main">
            {/* the selection's tools: a fixed row, never over the page text */}
            <div className="studio-ctxrow" data-testid="context-row">
              {previewMode !== 'print' ? <ContextToolbar /> : null}
            </div>
            <div className="studio-stage">
              {previewMode === 'print' ? (
                <div className="studio-print">
                  <PrintPreview />
                </div>
              ) : (
                <Canvas />
              )}
              {previewMode !== 'print' ? (
                <>
                  {previewMode === 'none' ? <ToolPalette /> : null}
                  <GhostActions />
                  <CoachMarks />
                </>
              ) : null}
              {previewMode === 'riso' ? (
                <span className="studio-risonote studio-float">
                  <Badge tone="info">Preview — fluorescent inks look brighter on paper</Badge>
                </span>
              ) : null}
            </div>
          </div>
          {panelOpen ? (
            <aside className="studio-side" aria-label="Side panel" data-no-select="">
              <div role="tablist" aria-label="Panels" className="studio-tabs">
                {TABS.map((t) => (
                  <button
                    key={t.id}
                    role="tab"
                    type="button"
                    id={`tab-${t.id}`}
                    aria-selected={tab === t.id}
                    aria-controls={`panel-${t.id}`}
                    className={tab === t.id ? 'is-on' : ''}
                    onClick={() => useView.getState().set({ tab: t.id })}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <div
                role="tabpanel"
                id={`panel-${tab}`}
                aria-labelledby={`tab-${tab}`}
                className="studio-panel"
              >
                {tab === 'inspector' ? (
                  <Inspector onRename={rename} />
                ) : tab === 'layers' ? (
                  <Layers />
                ) : (
                  <RisoPanel />
                )}
              </div>
            </aside>
          ) : null}
        </div>
        <PagesStrip />
      </div>
      <ExportDialog open={exportOpen} onOpenChange={setExportOpen} />
      <LayoutConfirm />
    </ScreenFrame>
  );
}
