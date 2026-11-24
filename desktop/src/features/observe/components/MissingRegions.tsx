import { useState } from 'react';
import type { RegionItem } from '../../../api/types';
import { Button, Icon } from '../../../ui';
import { plural } from '../lib/format';
import type { RegionPresence } from '../lib/presence';
import { regionName } from '../lib/regions';

export interface MissingRegionsProps {
  /** The regions judged absent or less than usual (see `missingRegions`). */
  missing: readonly RegionPresence[];
  byId: ReadonlyMap<number, RegionItem>;
  /** Reads a region without the filters. */
  onRun(region: RegionItem): void;
}

/**
 * The passages panel's list of what the filters leave out: regions with no passage under them ("Not present") and
 * regions far below their usual share ("Less than usual"), each with a button that reads the region without the
 * filters. Hidden when nothing is missing.
 */
export function MissingRegions({ missing, byId, onRun }: MissingRegionsProps) {
  const [open, setOpen] = useState(true);
  if (missing.length === 0) return null;
  const groups: { status: RegionPresence['status']; title: string; hint: string }[] = [
    { status: 'absent', title: 'Not present', hint: 'No passage of the region passes the filters' },
    {
      status: 'less',
      title: 'Less than usual',
      hint: 'Far fewer passages than the region’s size would lead you to expect',
    },
  ];
  return (
    <section
      className="sp-obs-miss"
      aria-label="Missing under the filters"
      data-testid="missing-regions"
    >
      <button
        type="button"
        className="sp-obs-sec__toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        title="Regions of the map that the filters leave out or thin out"
      >
        <Icon name={open ? 'chevron-down' : 'chevron-right'} size={16} />
        <span className="sp-obs-sec__title">Missing under the filters</span>
        <span className="sp-obs-sec__note t-meta">{plural(missing.length, 'region')}</span>
      </button>
      {open ? (
        <div className="sp-obs-sec__body">
          {groups.map((g) => {
            const rows = missing.filter((m) => m.status === g.status);
            if (rows.length === 0) return null;
            return (
              <div key={g.status} className="sp-obs-miss__group" data-status={g.status}>
                <h4 className="sp-obs-miss__title" title={g.hint}>
                  {g.title}
                </h4>
                <ul className="sp-obs-miss__list" aria-label={g.title}>
                  {rows.map((m) => {
                    const r = byId.get(m.id);
                    if (!r) return null;
                    return (
                      <li
                        key={m.id}
                        className="sp-obs-miss__row"
                        data-testid="missing-region"
                        data-level={m.level}
                        data-status={m.status}
                      >
                        <span className="sp-obs-miss__name" title={regionName(r)}>
                          {regionName(r)}
                        </span>
                        <span className="sp-obs-miss__meta t-meta">
                          {m.matches} of {plural(m.size, 'passage')}
                          {g.status === 'less' ? `, about ${Math.round(m.expected)} expected` : ''}
                        </span>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => onRun(r)}
                          data-testid="missing-run"
                          title={`Read ${regionName(r)} without the filters`}
                        >
                          Read without the filter
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
