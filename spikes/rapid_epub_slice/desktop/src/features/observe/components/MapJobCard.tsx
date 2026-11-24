import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { unwrap } from '../../../api/client';
import { useApi } from '../../../api/provider';
import { qk, useJob } from '../../../api/queries';
import type { MapGrouping, MapOut, RegionsOut } from '../../../api/types';
import { Button, IconButton } from '../../../ui';
import type { LayoutMode } from '../layoutStore';

export type MapJobState = 'running' | 'done' | 'failed' | 'note';

export interface MapJobView {
  state: MapJobState;
  title: string;
  detail: string;
  /** 0 to 100, or null when the engine has not said how far along it is. */
  percent: number | null;
}

/** How long the "done" card stays before it goes. */
export const MAP_JOB_DONE_MS = 3500;

const PLAIN = {
  theme: 'Grouping passages by theme',
  similar: 'Arranging passages by similarity',
  regions: 'Arranging passages and naming regions',
  themeRegions: 'Grouping passages by theme and naming regions',
} as const;

/** Which words describe the job being waited for. */
export function jobTitle(grouping: MapGrouping, view: 'map' | 'regions'): string {
  if (view === 'regions') return grouping === 'theme' ? PLAIN.themeRegions : PLAIN.regions;
  return grouping === 'theme' ? PLAIN.theme : PLAIN.similar;
}

/**
 * What the card says, from the engine's layout state. Null when there is nothing to say. The 3D map only waits for the
 * similarity layout (the broad spread is instant); the Overview waits for the layout job that also names the regions.
 */
export function mapJobView(
  view: 'map' | 'regions',
  grouping: MapGrouping,
  mode: LayoutMode,
  map: Pick<MapOut, 'layout' | 'layout_status'> | undefined,
  regions: Pick<RegionsOut, 'status'> | undefined,
  percent: number | null,
): MapJobView | null {
  const status =
    view === 'regions' ? regions?.status : mode === 'similar' ? map?.layout_status : undefined;
  const title = jobTitle(grouping, view);
  const where = view === 'regions' ? 'The Overview' : 'The map';
  switch (status) {
    case 'computing':
      return {
        state: 'running',
        title: `${title}\u2026`,
        detail: `${where} updates by itself when this is done. Your results and selection stay.`,
        percent,
      };
    case 'failed':
      return {
        state: 'failed',
        title:
          view === 'regions'
            ? 'The regions could not be worked out.'
            : grouping === 'theme'
              ? 'The passages could not be grouped by theme.'
              : 'The passages could not be arranged by similarity.',
        detail: `${where} keeps its current arrangement.`,
        percent: null,
      };
    case 'unavailable':
      return view === 'regions'
        ? {
            state: 'note',
            title: 'Too few passages for regions.',
            detail: 'The Overview needs at least 50 passages.',
            percent: null,
          }
        : map?.layout === 'pca'
          ? {
              state: 'note',
              title: 'Too few passages to arrange by similarity.',
              detail: 'Showing the broad spread.',
              percent: null,
            }
          : null;
    default:
      return null;
  }
}

/**
 * A small status card in the corner of the map for the work the engine does the first time an arrangement is asked for
 * (Group by theme, Similar together, the Overview's regions): what it is doing, how far along, that the map updates by
 * itself, a short done note, and a Try again when it failed. It never takes pointer events away from the map.
 */
export function MapJobCard({
  dbId,
  grouping,
  mode,
  view,
  map,
  regions,
}: {
  dbId: string;
  grouping: MapGrouping;
  mode: LayoutMode;
  /** 'map' for the 3D map, 'regions' for the Overview. */
  view: 'map' | 'regions';
  map: MapOut | undefined;
  regions: RegionsOut | undefined;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const status =
    view === 'regions' ? regions?.status : mode === 'similar' ? map?.layout_status : undefined;
  const jobId = view === 'regions' ? regions?.job_id : map?.layout_job_id;
  const running = status === 'computing';
  const job = useJob(running ? (jobId ?? undefined) : undefined).data;
  const percent =
    running && job && job.progress.total > 0
      ? Math.min(100, Math.round((job.progress.completed / job.progress.total) * 100))
      : null;

  // A brief "done" after a job that was seen running, for the same arrangement.
  const key = `${dbId}|${grouping}|${view}|${mode}`;
  const [done, setDone] = useState<string | null>(null);
  const was = useRef<{ key: string; running: boolean }>({ key, running: false });
  useEffect(() => {
    const prev = was.current;
    was.current = { key, running };
    if (prev.key === key && prev.running && status === 'ready') {
      setDone(key);
      const t = window.setTimeout(() => setDone(null), MAP_JOB_DONE_MS);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [key, running, status]);

  const [dismissed, setDismissed] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const retry = async () => {
    setRetrying(true);
    try {
      unwrap(await api.getMap(dbId, { edges: false, layout: 'umap', grouping }));
    } catch {
      /* the next fetch reports the state */
    } finally {
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.databases.map(dbId) }),
        qc.invalidateQueries({ queryKey: qk.databases.regions(dbId) }),
      ]);
      setRetrying(false);
    }
  };

  const live = mapJobView(view, grouping, mode, map, regions, percent);
  const shown: MapJobView | null =
    live && !(live.state === 'note' && dismissed === key)
      ? live
      : done === key && status === 'ready'
        ? {
            state: 'done',
            title: grouping === 'theme' ? 'Grouped by theme.' : 'Arranged by similarity.',
            detail: `${view === 'regions' ? 'The Overview' : 'The map'} has updated.`,
            percent: 100,
          }
        : null;
  if (!shown) return null;
  return (
    <div
      className="sp-mapjob"
      data-state={shown.state}
      role="status"
      aria-live="polite"
      data-testid="map-job-card"
    >
      <div className="sp-mapjob__head">
        <span className="sp-mapjob__dot" aria-hidden="true" />
        <span className="sp-mapjob__title t-14" data-testid="map-job-title">
          {shown.title}
        </span>
        {shown.state === 'running' && shown.percent !== null ? (
          <span className="sp-mapjob__pct t-meta" data-testid="map-job-percent">
            {shown.percent} %
          </span>
        ) : null}
        {shown.state === 'note' ? (
          <IconButton
            icon="close"
            size="sm"
            label="Close"
            onClick={() => setDismissed(key)}
            data-testid="map-job-close"
          />
        ) : null}
      </div>
      <p className="sp-mapjob__detail t-meta">{shown.detail}</p>
      {shown.state === 'running' ? (
        <div
          className="sp-mapjob__bar"
          role="progressbar"
          aria-label={shown.title}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={shown.percent ?? undefined}
          data-indeterminate={shown.percent === null ? 'true' : undefined}
        >
          <span
            className="sp-mapjob__fill"
            style={shown.percent === null ? undefined : { width: `${shown.percent}%` }}
          />
        </div>
      ) : null}
      {shown.state === 'failed' ? (
        <Button
          size="sm"
          variant="secondary"
          className="sp-mapjob__retry"
          loading={retrying}
          onClick={() => void retry()}
          data-testid="map-job-retry"
        >
          Try again
        </Button>
      ) : null}
    </div>
  );
}
