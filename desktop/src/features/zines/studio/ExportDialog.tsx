// Export: plain-language sizes, the empty-page warning, the format choice (booklet sheet, reader PDF, riso separations)
// and "Open file" / "Show in Explorer" afterwards. Printing happens in the main process (PrintService).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, Dialog, Segmented, Select, Switch, toast } from '../../../ui';
import type { ZineFormat } from '../model';
import { formatLabel, plainSize } from '../model';
import { geometry, paperSize } from '../impose';
import type { PrintRequest, PrintResult } from '../../../print/types';
import { emptyPageIndexes, useDoc, usePaper, useView } from '../store';
import { useRisoActions } from './RisoPanel';
import { flushSave } from './autosave';
import { PrintSheet } from './PrintSheet';
import { sheetSpecs } from '../impose';

type Fmt = 'imposed' | 'reader' | 'separations';
const PAPERS = [
  { value: 'A4', label: 'A4 (297 × 210 mm)' },
  { value: 'Letter', label: 'US Letter (279 × 216 mm)' },
  { value: 'A3', label: 'A3 (420 × 297 mm)' },
  { value: 'Tabloid', label: 'Tabloid (432 × 279 mm)' },
];

/** The size of an element, kept up to date: the sheet preview draws as large as its pane allows. */
function useBox(ref: React.RefObject<HTMLElement | null>, active: boolean) {
  const [box, setBox] = useState({ w: 520, h: 520 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!active || !el) return;
    const m = () => setBox({ w: Math.max(160, el.clientWidth), h: Math.max(160, el.clientHeight) });
    m();
    const ro = new ResizeObserver(m);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, active]);
  return box;
}

function slug(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/['‘’ʼ`]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'zine'
  ).slice(0, 40);
}

export function ExportDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const zine = useDoc((s) => s.zine)!;
  const pages = useDoc((s) => s.pages);
  const empty = emptyPageIndexes(pages);
  const imposable = zine.format !== 'reader';
  const [fmt, setFmt] = useState<Fmt>(imposable ? 'imposed' : 'reader');
  const [paper, setPaper] = usePaper();
  const [marks, setMarks] = useState(true);
  const [sheet, setSheet] = useState('1');
  const paneRef = useRef<HTMLDivElement | null>(null);
  // The pane's element exists only while the dialog is open; look again each time.
  const [paneReady, setPaneReady] = useState(false);
  const pane = useBox(paneRef, open && paneReady);
  const setPane = useCallback((el: HTMLDivElement | null) => {
    paneRef.current = el;
    setPaneReady(!!el);
  }, []);
  const [perInk, setPerInk] = useState(false);
  const [halftone, setHalftone] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Extract<PrintResult, { ok: true }> | null>(null);
  const platform = typeof window !== 'undefined' ? window.speculate : undefined;
  const { apply: applyRiso } = useRisoActions();
  // inks being tried in the Riso panel: the export applies them first, so the file has the inks on screen
  const draft = useView((s) => s.risoDraft);
  const trying =
    draft &&
    zine.riso.enabled &&
    (draft.inks.join() !== zine.riso.inks.join() ||
      draft.paper.toUpperCase() !== zine.riso.paper.toUpperCase())
      ? draft
      : null;
  // Each time the dialog opens it starts afresh: no old error, no old "Saved" result, the defaults for the format.
  // The paper is not reset: it is the one the print preview shows.
  useEffect(() => {
    if (!open) return;
    setFmt(zine.format !== 'reader' ? 'imposed' : 'reader');
    setMarks(true);
    setSheet('1');
    setPerInk(false);
    setHalftone(true);
    setError(null);
    setDone(null);
  }, [open]);

  const paperProblem = useMemo(() => {
    if (fmt === 'reader' || !imposable) return null;
    try {
      const p = paperSize(paper, zine.custom_mm);
      geometry(p.w, p.h);
      return null;
    } catch {
      return 'That paper is too small for this zine.';
    }
  }, [fmt, imposable, paper, zine.custom_mm]);

  const options = [
    ...(imposable ? [{ value: 'imposed' as const, label: 'Booklet sheet' }] : []),
    { value: 'reader' as const, label: 'Reader PDF' },
    ...(zine.riso.enabled ? [{ value: 'separations' as const, label: 'Riso separations' }] : []),
  ];

  const run = async () => {
    if (!platform) return;
    setError(null);
    setDone(null);
    setBusy(true);
    try {
      await flushSave();
      // The engine prints its own stored copy: if the last save did not go through, that copy is older than the screen.
      if (useDoc.getState().saveState !== 'saved') {
        setError(
          useDoc.getState().saveState === 'conflict'
            ? 'This zine was changed somewhere else, so your latest edits are not saved and the export would print the older copy. Choose "Reload latest" or "Keep mine" at the top, then export again.'
            : 'Your latest edits could not be saved, so the export would print an older copy. Retry the save at the top, then export again.',
        );
        return;
      }
      const tried = useView.getState().risoDraft;
      if (tried && trying) {
        const applied = await applyRiso({ inks: tried.inks, paper: tried.paper });
        if (!applied) {
          setError(
            'The new inks could not be applied, so nothing was exported. Apply them in the Inks panel to see why.',
          );
          return;
        }
        await flushSave();
      }
      const now = useDoc.getState().zine ?? zine;
      const req: PrintRequest = {
        kind: fmt,
        marks,
        perInk,
        halftone,
        overwrite: true,
        inks: now.riso.inks,
        pages: pages.length,
      };
      if (fmt !== 'reader') req.paper = paper;
      const hook = (window as unknown as { __zineExportPath?: string }).__zineExportPath;
      if (fmt === 'separations' && perInk) {
        const dir =
          hook ??
          (
            await platform.openFiles({ title: 'Choose a folder for the plates', directory: true })
          )[0];
        if (!dir) return;
        req.outputDir = dir;
      } else {
        const name = `${slug(zine.title)}-${fmt === 'reader' ? 'reader' : fmt === 'separations' ? 'separations' : 'booklet'}.pdf`;
        const path =
          hook ??
          (await platform.saveFile({
            title: 'Export PDF',
            defaultPath: name,
            filters: [{ name: 'PDF', extensions: ['pdf'] }],
          }));
        if (!path) return;
        req.outputPath = path;
      }
      const res = (await platform.printZine(zine.id, req as never)) as unknown as PrintResult;
      if (!res.ok) setError(res.message);
      else {
        setDone(res);
        toast({ tone: 'success', title: 'Exported', description: res.path });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The export failed.');
    } finally {
      setBusy(false);
    }
  };

  const specs = imposable ? sheetSpecs(zine.format as Exclude<ZineFormat, 'reader'>) : [];
  const reason = !platform ? 'Exporting needs the desktop app.' : (paperProblem ?? undefined);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      busy={busy}
      title="Export"
      description={plainSize({ ...zine, page_count: pages.length })}
      size="lg"
      className="export-dialog"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button
            variant="accent"
            loading={busy}
            disabledReason={reason}
            onClick={() => void run()}
          >
            Export
          </Button>
        </>
      }
    >
      <div className="export" data-testid="export-dialog">
        <div className="export__options">
          <Segmented
            label="Export as"
            className="export__format"
            value={fmt}
            onValueChange={(v) => setFmt(v)}
            options={options}
          />
          <p className="studio-hint">
            {fmt === 'imposed'
              ? `Pages are laid out on one ${zine.format === 'two_sheet16' ? 'pair of sheets' : 'sheet'} with cut and fold lines. ${formatLabel(zine.format)}.`
              : fmt === 'reader'
                ? 'One PDF page per zine page, at the finished size. Good for screens and for printing page by page.'
                : `One plate per ink (${zine.riso.inks.length}), black on white, with registration marks. Take these to a Riso studio.`}
          </p>
          {trying ? (
            <p className="studio-hint" data-testid="export-riso-draft">
              You are trying new inks ({trying.inks.length}). Exporting applies them first: every
              colour moves to the nearest ink and the undo history is cleared.
            </p>
          ) : null}
          {fmt !== 'reader' ? (
            <Select label="Paper" value={paper} onValueChange={setPaper} options={PAPERS} />
          ) : null}
          {fmt !== 'reader' ? (
            <Switch
              label="Cut, fold and registration marks"
              checked={marks}
              onCheckedChange={setMarks}
            />
          ) : null}
          {fmt === 'separations' ? (
            <>
              <Switch
                label="One file per ink"
                description="Otherwise one PDF, sheet by sheet, ink by ink."
                checked={perInk}
                onCheckedChange={setPerInk}
              />
              <Switch
                label="Halftone dots for pictures"
                description="Off prints pictures as solid tone."
                checked={halftone}
                onCheckedChange={setHalftone}
              />
            </>
          ) : null}
          {empty.length > 0 ? (
            <p className="export__warn" role="alert" data-testid="empty-warning">
              <Badge tone="warning">
                {empty.length === 1 ? '1 empty page' : `${empty.length} empty pages`}
              </Badge>{' '}
              {empty.length === 1
                ? `Page ${empty[0]! + 1} has nothing on it.`
                : `Pages ${empty.map((i) => i + 1).join(', ')} have nothing on them.`}{' '}
              They will print blank.
            </p>
          ) : null}
          {paperProblem ? (
            <p className="export__warn" role="alert">
              {paperProblem}
            </p>
          ) : null}
          {error ? (
            <p className="export__error" role="alert">
              {error}
            </p>
          ) : null}
          {done ? (
            <div className="export__done" data-testid="export-done" role="status">
              <p>
                Saved {done.paths.length > 1 ? `${done.paths.length} files` : 'the PDF'}
                {done.sheets
                  ? ` · ${done.sheets} ${done.sheets === 1 ? 'sheet' : 'sheets'}`
                  : ''} · {done.outputPages} {done.outputPages === 1 ? 'page' : 'pages'}.
              </p>
              <p className="export__path">{done.path}</p>
              <div className="studio-row">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void platform?.openPath(done.path)}
                >
                  Open file
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void platform?.showInFolder(done.path)}
                >
                  Show in Explorer
                </Button>
              </div>
              {fmt === 'separations' ? (
                <details className="export__note">
                  <summary>Taking this to a Riso studio</summary>
                  <ul>
                    <li>
                      You get one plate per ink, in this print order: {zine.riso.inks.join(', ')}.
                    </li>
                    <li>
                      Print each plate on its own drum, on the same paper, and feed the sheet back
                      in for the next ink.
                    </li>
                    <li>
                      Use a smooth, uncoated paper of about 80 to 100 g/m². The crosses in the
                      corners line the plates up.
                    </li>
                  </ul>
                </details>
              ) : null}
            </div>
          ) : null}
        </div>
        <div
          className="export__preview"
          data-testid="export-preview"
          aria-label="Preview of the export"
        >
          {specs.length > 1 && fmt !== 'reader' ? (
            <div className="export__previewbar" data-no-select="">
              <Segmented
                size="sm"
                label="Sheet"
                value={sheet}
                onValueChange={setSheet}
                options={specs.map((sp) => ({
                  value: String(sp.number),
                  label: `Sheet ${sp.number}`,
                }))}
              />
            </div>
          ) : null}
          <div className="export__pane" ref={setPane}>
            <PrintSheet
              fmt={fmt}
              marks={marks}
              paper={paper}
              sheet={sheet}
              maxW={pane.w - 8}
              maxH={pane.h - 8}
            />
          </div>
          <p className="export__caption studio-hint">
            {fmt === 'reader'
              ? 'The pages as they are in the reader PDF.'
              : marks
                ? 'Solid lines are cut, dashed lines are folds.'
                : 'Marks are off: the sheet prints with the pages only.'}
          </p>
        </div>
      </div>
    </Dialog>
  );
}
