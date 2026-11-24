import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Dialog, toast } from '../../ui';
import { useApi } from '../../api/provider';
import { useCancelJob, useJob } from '../../api/queries';
import { TERMINAL_JOB_STATUSES } from '../../api/types';
import { navigate } from '../../app/router';
import { OllamaDown } from '../embed';
import { trackJob } from '../library/shell-adapter';
import { fileName } from '../library/format';
import { useBusyGuard } from '../library/common';
import {
  archiveEndpoints,
  useArchivePreview,
  type ArchiveJob,
} from './archiveApi';
import {
  addsNothing,
  modelNotes,
  previewHeadline,
  previewRows,
  projectRoute,
  type ImportResult,
} from './archiveLogic';
import './archive.css';

export interface ImportDialogOptions {
  /** Start as soon as the preview has loaded (the bundled sample: the user already chose to open it). */
  autoStart?: boolean;
  /** Called with the result instead of opening the Projects screen. */
  onImported?: (result: ImportResult) => void;
  title?: string;
}

/**
 * Import a `.speculate` file. First a preview of what will be added, reused and renamed (nothing is written yet), then
 * the import runs as a job, with its progress here and in Jobs, and the imported project opens.
 */
export function ImportProjectDialog({
  path,
  onClose,
  ...options
}: {
  path: string | null;
  onClose: () => void;
} & ImportDialogOptions) {
  return path ? <ImportInner key={path} path={path} onClose={onClose} {...options} /> : null;
}

function ImportInner({
  path,
  onClose,
  autoStart,
  onImported,
  title = 'Import project',
}: { path: string; onClose: () => void } & ImportDialogOptions) {
  const api = useApi();
  const qc = useQueryClient();
  const preview = useArchivePreview(path);
  const [jobId, setJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { busy, run } = useBusyGuard();
  const job = useJob(jobId ?? undefined, 500);
  const cancel = useCancelJob();
  const [asked, setAsked] = useState(false);
  const opened = useRef(false);
  const p = preview.data;
  const j = job.data as ArchiveJob | undefined;
  const running = jobId !== null && (!j || !TERMINAL_JOB_STATUSES.includes(j.status));
  const failed = j && (j.status === 'failed' || j.status === 'cancelled' || j.status === 'interrupted');

  useEffect(() => {
    if (!j || j.status !== 'completed' || opened.current) return;
    opened.current = true;
    void qc.invalidateQueries(); // an import touches every list
    const result = j.result as unknown as ImportResult | null | undefined;
    if (result?.project_id) {
      if (onImported) onImported(result);
      else navigate(projectRoute(result.project_id));
    }
    onClose();
  }, [j, qc, onClose, onImported]);

  const start = () =>
    void run(async () => {
      setError(null);
      try {
        const started = await archiveEndpoints(api).startImport(path);
        trackJob(started.id);
        setJobId(started.id);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'The import could not be started.');
      }
    });

  const autoStarted = useRef(false);
  useEffect(() => {
    if (!autoStart || !p || autoStarted.current) return;
    autoStarted.current = true;
    start();
  });

  const doCancel = () => {
    if (!jobId || asked || cancel.isPending) return;
    setAsked(true);
    cancel.mutate(jobId, {
      onError: (e) => {
        setAsked(false);
        toast({ title: 'Could not cancel the import', description: e.message, tone: 'danger' });
      },
    });
  };

  const rows = p ? previewRows(p) : [];
  const notes = p ? modelNotes(p.models) : [];
  const total = j?.progress.total ?? 0;
  const pct = j && total > 0 ? Math.round((j.progress.completed / total) * 100) : null;
  const refusal = preview.isError ? (preview.error as Error).message : null;

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      busy={busy}
      title={title}
      description={p ? previewHeadline(p) : fileName(path)}
      size="lg"
      footer={
        running ? (
          <>
            <Button variant="ghost" loading={asked || cancel.isPending} onClick={doCancel}>
              {asked ? 'Cancelling…' : 'Cancel import'}
            </Button>
            <Button variant="secondary" onClick={onClose}>
              Keep working
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              {refusal || failed ? 'Close' : 'Cancel'}
            </Button>
            {p && !failed ? (
              <Button variant="primary" icon="upload" loading={busy} onClick={start}>
                {addsNothing(p) ? 'Open existing project' : 'Import project'}
              </Button>
            ) : null}
          </>
        )
      }
    >
      <div className="sp-archive" data-testid="import-dialog">
        {preview.isPending ? (
          <p className="t-meta" role="status">
            Reading {fileName(path)}…
          </p>
        ) : refusal ? (
          <div className="sp-archive__banner sp-archive__banner--danger" role="alert" data-testid="import-refused">
            <p>
              <strong>This project cannot be imported.</strong> {refusal}
            </p>
          </div>
        ) : p ? (
          <>
            <section className="sp-archive__block" aria-label="Project">
              <h3 className="t-title sp-archive__name" data-testid="import-name">
                {p.project.final_name}
              </h3>
              {p.project.description ? <p className="t-14">{p.project.description}</p> : null}
              {p.project.renamed ? (
                <p className="t-meta" data-testid="import-renamed">
                  You already have a project called “{p.project.name}”, so this one will be called “
                  {p.project.final_name}”.
                </p>
              ) : null}
            </section>
            {addsNothing(p) ? (
              <div className="sp-archive__banner" data-testid="import-already">
                <p>
                  <strong>This project is already in your library.</strong> Importing it again adds
                  nothing.
                </p>
              </div>
            ) : (
              <section className="sp-archive__block" aria-label="What will be added">
                <h3 className="t-label">What will happen</h3>
                <ul className="sp-archive__rows" data-testid="import-rows">
                  {rows.map((r) => (
                    <li key={r.kind} className="sp-archive__row">
                      <span className="sp-archive__kind">{r.label}</span>
                      <span className="sp-archive__what">{r.text}</span>
                      {r.notes.map((n) => (
                        <span key={n} className="t-meta sp-archive__rownote">
                          {n}
                        </span>
                      ))}
                    </li>
                  ))}
                </ul>
                {p.tags.add.length || p.tags.existing ? (
                  <p className="t-meta">
                    Tags merge by name
                    {p.tags.add.length ? `; new: ${p.tags.add.join(', ')}` : ''}.
                  </p>
                ) : null}
                <p className="t-meta">
                  Nothing in your library is replaced. A book you already have is reused.
                </p>
                {p.items.length ? (
                  <details className="sp-archive__details">
                    <summary>Show every item</summary>
                    <ul className="sp-archive__items">
                      {p.items.slice(0, 200).map((it, i) => (
                        <li key={`${it.kind}-${i}`}>
                          <Badge>{it.kind}</Badge> {it.new_name ?? it.name}{' '}
                          <span className="t-meta">
                            {it.action === 'reuse' ? 'already here' : (it.note ?? 'new')}
                            {it.new_name ? ` (renamed from “${it.name}”)` : ''}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </section>
            )}
            {notes.map((n) => (
              <div key={n.text} className="sp-archive__model" data-testid="import-model-note">
                <p className="t-14">{n.text}</p>
                {n.action === 'check-ollama' ? <OllamaDown settingsLink={false} /> : null}
                {n.action === 'install' ? (
                  <Button size="sm" variant="secondary" onClick={() => navigate('/settings?section=models')}>
                    Open Settings, Models
                  </Button>
                ) : null}
              </div>
            ))}
            {p.warnings.map((w) => (
              <p key={w} className="sp-archive__note">
                <Badge tone="warning">Note</Badge> {w}
              </p>
            ))}
          </>
        ) : null}
        {jobId ? (
          <div className="sp-archive__progress" data-testid="import-progress">
            <div
              className="sp-archive__bar"
              role="progressbar"
              aria-label="Importing"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct ?? undefined}
            >
              <span style={{ width: `${pct ?? (running ? 8 : 0)}%` }} />
            </div>
            <p className="t-meta" role="status">
              {running
                ? `${j?.progress.stage ?? 'starting'}${total > 0 ? ` · ${j?.progress.completed ?? 0} of ${total}` : ''}. This keeps going in Jobs if you close this.`
                : ''}
            </p>
          </div>
        ) : null}
        {failed && j?.error ? (
          <div className="sp-archive__banner sp-archive__banner--danger" role="alert">
            <p>
              <strong>{j.status === 'cancelled' ? 'The import was cancelled.' : 'The import did not finish.'}</strong>{' '}
              {j.status === 'cancelled'
                ? 'Nothing was added to your library.'
                : j.error.message}
            </p>
          </div>
        ) : null}
        {error ? (
          <p className="sp-archive__error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
