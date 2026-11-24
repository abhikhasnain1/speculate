import { useState } from 'react';
import { Badge, Button, EmptyState, Sheet, StatusBadge, toast } from '../ui';
import { useCancelJob } from '../api/queries';
import { dismissJob, useJobs } from './jobs';
import { errorMessage } from './errors';
import type { JobView } from './jobs';
import { shellStore } from './shellState';

function statusBadge(j: JobView) {
  switch (j.job.status) {
    case 'queued':
      return <StatusBadge tone="neutral" label="Queued" busy />;
    case 'running':
      return <StatusBadge tone="info" label="Running" busy />;
    case 'completed':
      return <StatusBadge tone="success" label="Done" />;
    case 'failed':
      return <StatusBadge tone="danger" label="Failed" />;
    case 'cancelled':
      return <Badge>Cancelled</Badge>;
    default:
      return <StatusBadge tone="warning" label="Interrupted" />;
  }
}

function JobRow({ j }: { j: JobView }) {
  const cancel = useCancelJob();
  // The engine stops a job at its next checkpoint, so the row says "Cancelling…" until the job itself reports it.
  const [asked, setAsked] = useState(false);
  const doCancel = () => {
    if (cancel.isPending || asked) return;
    setAsked(true);
    cancel.mutate(j.job.id, {
      onError: (e) => {
        setAsked(false);
        toast({
          title: `Could not cancel ${j.label}`,
          description: errorMessage(e),
          tone: 'danger',
        });
      },
    });
  };
  const pct = j.fraction == null ? null : Math.round(j.fraction * 100);
  return (
    <li className="sp-jobs__row" data-testid="job-row">
      <div className="sp-jobs__head">
        <span className="sp-jobs__label">{j.label}</span>
        {statusBadge(j)}
      </div>
      <div
        className="sp-jobs__bar"
        role="progressbar"
        aria-label={j.label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct ?? undefined}
      >
        <span style={{ width: `${pct ?? (j.active ? 8 : 0)}%` }} />
      </div>
      <div className="sp-jobs__foot">
        <span className="t-meta">
          {j.job.progress.stage}
          {j.job.progress.total > 0
            ? ` · ${j.job.progress.completed} of ${j.job.progress.total}`
            : ''}
        </span>
        {j.active ? (
          <Button size="sm" variant="ghost" loading={cancel.isPending || asked} onClick={doCancel}>
            {asked ? 'Cancelling…' : 'Cancel'}
          </Button>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => dismissJob(j.job.id)}>
            Close
          </Button>
        )}
      </div>
      {j.job.error ? <p className="sp-jobs__error">{j.job.error.message}</p> : null}
    </li>
  );
}

export function JobsSheet() {
  const open = shellStore.use((s) => s.jobsOpen);
  const { jobs } = useJobs();
  return (
    <Sheet
      open={open}
      onOpenChange={(o) => shellStore.set({ jobsOpen: o })}
      title="Jobs"
      width={400}
    >
      {jobs.length === 0 ? (
        <EmptyState
          compact
          title="Nothing running"
          description="Embedding and export jobs show up here."
          illustration="tray"
        />
      ) : (
        <ul className="sp-jobs">
          {jobs.map((j) => (
            <JobRow key={j.job.id} j={j} />
          ))}
        </ul>
      )}
    </Sheet>
  );
}
