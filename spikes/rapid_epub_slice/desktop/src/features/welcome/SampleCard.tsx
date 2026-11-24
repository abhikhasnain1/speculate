import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '../../ui';
import { unwrap } from '../../api';
import { useApi } from '../../api/provider';
import { useJob } from '../../api/queries';
import { TERMINAL_JOB_STATUSES } from '../../api/types';
import { navigate } from '../../app/router';
import { prefsStore, useActiveProject } from '../../shell';
import { useEngineStatus } from '../../shell/EngineBanner';
import { useBusyGuard } from '../library/common';
import { trackJob } from '../library/shell-adapter';
import { archiveEndpoints, type ArchiveJob } from '../projects/archiveApi';
import { projectRoute, type ImportResult } from '../projects/archiveLogic';
import { ImportProjectDialog } from '../projects/ImportProjectDialog';
import mapThumb from './sample-map.png';
import mapThumbNight from './sample-map-night.png';
import { SAMPLE_FACTS, SAMPLE_TITLE, SAMPLE_PARTS, useSampleArchive } from './sample';

/**
 * "Open the sample": the bundled project archive goes through the same import as any `.speculate` file. When the library
 * already holds it (the engine knows the project by its id) nothing is imported again: the job only finds the project.
 * Either way the project becomes the active one and the app lands on its map.
 */
export function SampleCard() {
  const api = useApi();
  const qc = useQueryClient();
  const sample = useSampleArchive();
  const { setProjectId } = useActiveProject();
  const { busy, run } = useBusyGuard();
  const [dialogPath, setDialogPath] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const job = useJob(jobId ?? undefined, 400);
  const j = job.data as ArchiveJob | undefined;
  const handled = useRef(false);
  // On a first start the engine may still be coming up; a click then would only say "not ready". The button waits
  // instead. Without a desktop shell (browser, tests) there is no status, and the engine is taken as ready.
  const engine = useEngineStatus();
  const engineStarting = engine !== null && !engine.ready;

  const land = useCallback(
    async (result: ImportResult) => {
      setProjectId(result.project_id);
      prefsStore.set({ firstRun: false });
      await qc.invalidateQueries();
      let target = projectRoute(result.project_id);
      try {
        const project = unwrap(await api.getProject(result.project_id)).project;
        const db = project.items.find((i) => i.item_kind === 'db' && !i.trashed && !i.missing);
        if (db) target = `/observe/${db.item_id}`; // the map: the quickest way to see what a project is
      } catch {
        /* the Projects screen is a fine place to land too */
      }
      navigate(target);
    },
    [api, qc, setProjectId],
  );

  useEffect(() => {
    if (!j || handled.current || !TERMINAL_JOB_STATUSES.includes(j.status)) return;
    handled.current = true;
    if (j.status === 'completed') {
      void land(j.result as unknown as ImportResult);
    } else {
      setJobId(null);
      setError(j.error?.message ?? 'The sample could not be opened.');
    }
  }, [j, land]);

  const open = () => {
    if (sample.status !== 'ready' || engineStarting) return;
    const path = sample.path;
    void run(async () => {
      setError(null);
      try {
        const preview = await archiveEndpoints(api).inspect(path);
        if (preview.project.already_imported) {
          const started = await archiveEndpoints(api).startImport(path);
          trackJob(started.id);
          handled.current = false;
          setJobId(started.id);
        } else {
          setDialogPath(path);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : 'The sample could not be opened.');
      }
    });
  };

  const opening = busy || (jobId !== null && !(j && TERMINAL_JOB_STATUSES.includes(j.status)));
  return (
    <article className="sp-welcome__choice" aria-labelledby="w-sample" data-testid="welcome-sample">
      <img
        className="sp-welcome__sampleimg sp-welcome__sampleimg--light"
        src={mapThumb}
        alt=""
        width={1280}
        height={480}
      />
      <img
        className="sp-welcome__sampleimg sp-welcome__sampleimg--night"
        src={mapThumbNight}
        alt=""
        width={1280}
        height={480}
      />
      <h2 id="w-sample" className="t-title">
        {SAMPLE_TITLE}
      </h2>
      <p className="t-meta" data-testid="welcome-sample-facts">
        {SAMPLE_FACTS}
      </p>
      <p className="sp-welcome__choicetext">{SAMPLE_PARTS}</p>
      <div className="sp-welcome__choiceaction">
        <Button
          variant="primary"
          size="lg"
          icon="observe"
          loading={opening || sample.status === 'checking' || engineStarting}
          disabled={sample.status === 'missing'}
          onClick={open}
          data-testid="welcome-open-sample"
        >
          {opening ? 'Opening…' : engineStarting ? 'Getting ready…' : 'Open the sample'}
        </Button>
        {sample.status === 'missing' ? (
          <p className="t-meta" data-testid="welcome-sample-missing">
            The sample is not part of this build.
          </p>
        ) : null}
        {error ? (
          <p className="sp-welcome__error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <ImportProjectDialog
        path={dialogPath}
        title="Open the sample"
        autoStart
        onImported={(r) => void land(r)}
        onClose={() => setDialogPath(null)}
      />
    </article>
  );
}
