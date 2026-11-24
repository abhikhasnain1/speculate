import { useState } from 'react';
import type { ProjectItemKind } from '../../api/types';
import { Badge, Button, Dialog, Switch, toast } from '../../ui';
import { useApi } from '../../api/provider';
import type { Project } from '../../api/types';
import { trackJob } from '../library/shell-adapter';
import { errorText, useBusyGuard } from '../library/common';
import { useRemoveProjectItem } from '../../api/queries/library';
import { archiveEndpoints, canChooseArchive, chooseExportPath, useExportPlan } from './archiveApi';
import { COPYRIGHT_REMINDER, exportFileName, leaveOutNote, planSummary, themeWordsNote } from './archiveLogic';
import './archive.css';

/**
 * Export one project as a `.speculate` file. Shows what goes in, the quiet copyright reminder and the choice to leave
 * the book files out; the save dialog is the one the app uses for every export. The work then runs as a job.
 */
export function ExportProjectDialog({
  project,
  onClose,
}: {
  project: Project | null;
  onClose: () => void;
}) {
  return project ? <ExportInner key={project.id} project={project} onClose={onClose} /> : null;
}

function ExportInner({ project, onClose }: { project: Project; onClose: () => void }) {
  const api = useApi();
  const plan = useExportPlan(project.id);
  const [includeBooks, setIncludeBooks] = useState(true);
  const [wordsChoice, setWordsChoice] = useState<boolean | null>(null); // null: the default, on when there are words
  const [error, setError] = useState<string | null>(null);
  const { busy, run } = useBusyGuard();
  const removeItem = useRemoveProjectItem();
  const dropItem = (it: { kind: string; id: string; name: string }) =>
    removeItem
      .mutateAsync({ projectId: project.id, kind: it.kind as ProjectItemKind, itemId: it.id })
      .then(() => plan.refetch())
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'It could not be removed.'));
  const available = canChooseArchive();
  const data = plan.data;
  const wordsAvailable = Boolean(data?.theme_words);
  const includeWords = wordsAvailable && (wordsChoice ?? true);

  const start = () =>
    void run(async () => {
      setError(null);
      try {
        const path = await chooseExportPath(exportFileName(project.name));
        if (!path) return; // the save dialog was cancelled: nothing to say
        const job = await archiveEndpoints(api).startExport(project.id, path, includeBooks, includeWords);
        trackJob(job.id);
        toast({
          title: `Exporting “${project.name}”`,
          description: 'It runs in the background. Progress is in Jobs.',
          tone: 'neutral',
        });
        onClose();
      } catch (e) {
        setError(e instanceof Error ? e.message : 'The export could not be started.');
      }
    });

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      busy={busy}
      title="Export project"
      description={`“${project.name}” becomes one .speculate file that opens on another computer or can be sent to someone.`}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            icon="download"
            loading={busy}
            disabledReason={
              !available
                ? 'Exporting needs the desktop app.'
                : plan.isError
                  ? 'The project could not be read.'
                  : plan.isPending
                    ? 'Reading the project…'
                    : undefined
            }
            onClick={start}
          >
            Export…
          </Button>
        </>
      }
    >
      <div className="sp-archive" data-testid="export-dialog">
        <section className="sp-archive__block" aria-label="What goes in">
          <h3 className="t-label">What goes in</h3>
          {plan.isPending ? (
            <p className="t-meta">Reading the project…</p>
          ) : plan.isError ? (
            <p className="sp-archive__error" role="alert">
              {errorText(plan)}{' '}
              <Button size="sm" variant="ghost" onClick={() => void plan.refetch()}>
                Try again
              </Button>
            </p>
          ) : data ? (
            <>
              <p className="t-14" data-testid="export-summary">
                {planSummary(data)}
              </p>
              <p className="t-meta">
                Its sources, databases (with vectors, map and regions), texts with every variant and
                effect, groups, zines, tags and details.
              </p>
              {data.warnings.map((w) => (
                <p key={w} className="sp-archive__note">
                  <Badge tone="warning">Note</Badge> {w}
                </p>
              ))}
              {(data.stale_items ?? []).map((it) => (
                <p key={it.id} className="sp-archive__note">
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={removeItem.isPending && removeItem.variables?.itemId === it.id}
                    disabled={removeItem.isPending}
                    onClick={() => void dropItem(it)}
                  >
                    {it.name ? `Remove ${it.name} from the project` : `Remove it from the project`}
                  </Button>
                </p>
              ))}
            </>
          ) : null}
        </section>
        <Switch
          checked={includeBooks}
          onCheckedChange={setIncludeBooks}
          disabled={busy}
          label="Include the book files"
          description={leaveOutNote(includeBooks, data?.book_file_bytes ?? 0)}
        />
        {data ? (
          <Switch
            checked={includeWords}
            onCheckedChange={setWordsChoice}
            disabled={busy || !wordsAvailable}
            label="Include prepared theme words"
            description={themeWordsNote(includeWords, data)}
          />
        ) : null}
        <p className="t-meta sp-archive__copyright" data-testid="export-copyright">
          {COPYRIGHT_REMINDER}
        </p>
        {error ? (
          <p className="sp-archive__error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
