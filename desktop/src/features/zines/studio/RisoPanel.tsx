// Riso settings and preview controls: the "Print with Riso" switch, one to three inks, the paper colour, and the
// preview (offset, grain). Turning riso on asks the engine to convert every colour and shows what moved. Inks and paper
// can be tried freely: a click only changes the draft the preview shows, and the colours convert once, when the person
// applies the draft (or exports).
import { useMemo, useState } from 'react';
import { Badge, Button, ConfirmDialog, Slider, Switch, toast } from '../../../ui';
import { useRisoInks, useZineEndpoints } from '../api';
import type { RisoReport } from '../model';
import { DEFAULT_PAPER, MAX_INKS } from '../model';
import { catalogueMap, FLUORESCENT } from '../riso';
import { useDoc, useView } from '../store';
import { flushSave } from './autosave';

const PAPERS = [
  { hex: '#F7F3EA', name: 'Warm white' },
  { hex: '#FFFFFF', name: 'Bright white' },
  { hex: '#EFE6D2', name: 'Cream' },
  { hex: '#E8D9B5', name: 'Kraft' },
  { hex: '#D9DCE0', name: 'Grey' },
];

type RisoChange = { enabled?: boolean; inks?: string[]; paper?: string };

export function useRisoActions() {
  const ep = useZineEndpoints();
  const [report, setReport] = useState<RisoReport | null>(null);
  const [busy, setBusy] = useState(false);
  /**
   * The engine rewrites every colour, so the document is frozen for the whole round trip: the pending save goes first,
   * nothing can be edited meanwhile, and the answer then replaces the pages (and the undo history) as a whole.
   */
  const apply = async (riso: RisoChange): Promise<boolean> => {
    if (busy || !useDoc.getState().zine) return false;
    setBusy(true);
    useDoc.getState().setFrozen(true);
    try {
      await flushSave();
      if (useDoc.getState().saveState !== 'saved') {
        toast({
          tone: 'danger',
          title: 'Could not change riso mode',
          description: 'Your latest changes are not saved yet. Fix that first, then try again.',
        });
        return false;
      }
      const z = useDoc.getState().zine!;
      const r = await ep.patch(z.id, {
        expected_revision: z.revision,
        riso,
        pages: useDoc.getState().pages,
      });
      if (!r.ok) {
        toast({
          tone: 'danger',
          title: 'Could not change riso mode',
          description: r.error.message,
        });
        return false;
      }
      const { pages, riso_report, ...meta } = r.data.zine;
      useView.getState().set({ editingId: null, cropId: null, risoDraft: null });
      useDoc.setState((st) => ({
        pages: pages ?? st.pages,
        zine: {
          ...(st.zine as NonNullable<typeof st.zine>),
          ...meta,
          riso: r.data.zine.riso,
          revision: r.data.zine.revision,
        },
        // The conversion rewrote colours: earlier undo steps would put free colours back into a riso zine.
        undoStack: [],
        redoStack: [],
        selection: [],
        // The engine already holds these pages.
        version: st.version + 1,
        savedVersion: st.version + 1,
        saveState: 'saved',
        saveError: null,
      }));
      setReport(riso_report ?? null);
      if (riso_report && riso_report.changed_count > 0) {
        toast({
          tone: 'info',
          title: `${riso_report.changed_count} ${riso_report.changed_count === 1 ? 'colour' : 'colours'} moved to the nearest ink`,
        });
      }
      return true;
    } catch (e) {
      toast({
        tone: 'danger',
        title: 'Could not change riso mode',
        description: e instanceof Error ? e.message : 'The engine did not answer.',
      });
      return false;
    } finally {
      useDoc.getState().setFrozen(false);
      setBusy(false);
    }
  };
  return { apply, report, busy };
}

const CONSEQUENCE =
  'Every colour in this zine is converted to the nearest ink, and the undo history is cleared, so you cannot step back past this point.';
function describe(change: RisoChange): { title: string; description: string; confirm: string } {
  if (change.enabled === true)
    return { title: 'Print with Riso?', description: CONSEQUENCE, confirm: 'Turn on Riso' };
  if (change.enabled === false)
    return {
      title: 'Turn off Riso?',
      description:
        'The inks become ordinary colours again, and the undo history is cleared, so you cannot step back past this point.',
      confirm: 'Turn off Riso',
    };
  return { title: 'Apply the inks?', description: CONSEQUENCE, confirm: 'Apply' };
}

export function RisoPanel() {
  const zine = useDoc((s) => s.zine)!;
  const inks = useRisoInks().data;
  const cat = useMemo(() => catalogueMap(inks?.inks), [inks]);
  const view = useView();
  const { apply, report, busy } = useRisoActions();
  const [pending, setPending] = useState<RisoChange | null>(null);
  const dialog = pending ? describe(pending) : null;
  const riso = zine.riso;
  // what the chips show: the draft being tried, else what the zine has
  const draft = view.risoDraft;
  const shown = draft ?? { inks: riso.inks, paper: riso.paper };
  const changed =
    draft !== null &&
    (draft.paper.toUpperCase() !== riso.paper.toUpperCase() ||
      draft.inks.join() !== riso.inks.join());
  const tryDraft = (next: { inks: string[]; paper: string }) => {
    const same =
      next.paper.toUpperCase() === riso.paper.toUpperCase() &&
      next.inks.join() === riso.inks.join();
    view.set({ risoDraft: same ? null : next });
  };
  const toggleInk = (id: string) => {
    const has = shown.inks.includes(id);
    const next = has ? shown.inks.filter((i) => i !== id) : [...shown.inks, id].slice(0, MAX_INKS);
    if (next.length === 0) return;
    tryDraft({ inks: next, paper: shown.paper });
  };
  return (
    <div className="studio-riso" data-testid="riso-panel">
      <Switch
        label="Print with Riso"
        description="Limit colours to one to three inks, ready for a Risograph."
        checked={riso.enabled}
        disabled={busy}
        onCheckedChange={(on) =>
          setPending(
            on
              ? {
                  enabled: true,
                  inks: shown.inks.length ? shown.inks : ['fluorescent_pink', 'blue'],
                  paper: shown.paper || DEFAULT_PAPER,
                }
              : { enabled: false },
          )
        }
      />
      {draft && changed && riso.enabled ? (
        <div className="studio-riso__apply" data-testid="riso-draft" role="status">
          <p className="studio-hint">
            Trying new inks. Nothing is converted until you apply them; applying moves every colour
            to the nearest ink and clears the undo history.
          </p>
          <div className="studio-row">
            <Button
              size="sm"
              variant="accent"
              loading={busy}
              onClick={() => void apply({ inks: draft.inks, paper: draft.paper })}
            >
              Apply inks
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => view.set({ risoDraft: null })}
            >
              Discard
            </Button>
          </div>
        </div>
      ) : null}
      <fieldset className="studio-inks" disabled={busy}>
        <legend className="studio-h">
          Inks ({shown.inks.length} of {MAX_INKS})
        </legend>
        <div className="studio-inkgrid">
          {(inks?.inks ?? []).map((ink) => {
            const on = shown.inks.includes(ink.id);
            return (
              <button
                key={ink.id}
                type="button"
                className={`studio-inkchip ${on ? 'is-on' : ''}`}
                aria-pressed={on}
                aria-label={ink.name}
                title={`${ink.name}${FLUORESCENT.has(ink.id) ? ' (fluorescent)' : ''}`}
                disabled={!on && shown.inks.length >= MAX_INKS}
                onClick={() => toggleInk(ink.id)}
              >
                <span style={{ background: ink.hex }} />
                <em>{ink.name}</em>
              </button>
            );
          })}
        </div>
        <legend className="studio-h">Paper</legend>
        <div className="studio-row">
          {PAPERS.map((p) => (
            <button
              key={p.hex}
              type="button"
              className={`studio-paper ${shown.paper.toUpperCase() === p.hex ? 'is-on' : ''}`}
              style={{ background: p.hex }}
              aria-label={`Paper: ${p.name}`}
              aria-pressed={shown.paper.toUpperCase() === p.hex}
              title={p.name}
              onClick={() => tryDraft({ inks: shown.inks, paper: p.hex })}
            />
          ))}
        </div>
      </fieldset>
      {report ? (
        <p className="studio-hint" role="status" data-testid="riso-report">
          {report.changed_count === 0
            ? 'Every colour already matches your inks.'
            : `${report.changed_count} ${report.changed_count === 1 ? 'colour' : 'colours'} moved to the nearest ink.`}
        </p>
      ) : null}
      <div className="studio-riso__preview">
        <h2 className="studio-h">Preview</h2>
        <Button
          size="sm"
          variant={view.previewMode === 'riso' ? 'accent' : 'secondary'}
          shortcut="Alt+R"
          disabledReason={riso.enabled ? undefined : 'Turn on Print with Riso first.'}
          onClick={() => view.set({ previewMode: view.previewMode === 'riso' ? 'none' : 'riso' })}
        >
          {view.previewMode === 'riso' ? 'Hide riso preview' : 'Show riso preview'}
        </Button>
        <Slider
          label="Offset (misregistration)"
          value={view.riso.offset}
          min={0}
          max={2}
          step={0.1}
          onValueChange={(v) => view.set({ riso: { ...view.riso, offset: v } })}
          formatValue={(v) => (v === 0 ? 'Off' : `${(v * 0.25).toFixed(2)} mm`)}
        />
        <Slider
          label="Grain"
          value={view.riso.grain}
          min={0}
          max={1}
          step={0.05}
          onValueChange={(v) => view.set({ riso: { ...view.riso, grain: v } })}
          formatValue={(v) => `${Math.round(v * 100)}%`}
        />
        <Badge tone="info">Preview — fluorescent inks look brighter on paper</Badge>
        <p className="studio-hint">
          The preview never changes your zine. Colours:{' '}
          {shown.inks.map((i) => cat.get(i)?.name ?? i).join(', ') || 'none'}.
        </p>
      </div>
      {pending && dialog ? (
        <ConfirmDialog
          open
          onOpenChange={(o) => {
            if (!o) setPending(null);
          }}
          title={dialog.title}
          description={dialog.description}
          confirmLabel={dialog.confirm}
          onConfirm={() => void apply(pending)}
        />
      ) : null}
    </div>
  );
}
