import { useId, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { FacetField, Facets } from '../../../api/types';
import { Button, ErrorState, Icon, Skeleton } from '../../../ui';
import { plural } from '../lib/format';
import {
  barsFor,
  chunkCountsOf,
  clearField,
  isActive,
  matchingSources,
  passagesIn,
  toggleValue,
  valueCount,
  type Bar,
  type FilterState,
} from './algebra';
import './filters.css';

/** What is selected on the map, as one source id per selected passage (a region will fill this the same way). */
export interface FilterSelection {
  label: string;
  sourceIds: readonly string[];
}

export interface FiltersPanelProps {
  facets: Facets | null;
  loading: boolean;
  error?: string;
  onRetry?(): void;
  filters: FilterState;
  onChange(next: FilterState): void;
  selection?: FilterSelection | null;
  /** Opens the panel when a filter is made elsewhere (a legend click). */
  open: boolean;
  onOpenChange(open: boolean): void;
  /** Where the open panel is drawn (over the map); without one it opens in place, below its header. */
  bodyHost?: HTMLElement | null;
  /** Something that filters the map besides the source fields (a saved label's score threshold), shown on the head's line. */
  extra?: ReactNode;
}

/** The open body, drawn in `host` when there is one (over the map), else where it is. */
const withHost = (host: HTMLElement | null | undefined, body: ReactElement) =>
  host ? createPortal(body, host) : body;

const pct = (n: number, of: number) => (of > 0 ? Math.max(0, Math.min(100, (n / of) * 100)) : 0);

function BarRow({
  field,
  bar,
  max,
  selectionSize,
  onToggle,
}: {
  field: FacetField;
  bar: Bar;
  max: number;
  selectionSize: number;
  onToggle(): void;
}) {
  const share = bar.shared !== undefined && selectionSize > 0 ? bar.shared / selectionSize : null;
  const name = `${bar.label}: ${plural(bar.match, 'passage')} of ${bar.total}${
    share !== null ? `, ${Math.round(share * 100)}% of the selection` : ''
  }`;
  return (
    <button
      type="button"
      className="sp-flt-row"
      aria-pressed={bar.selected}
      aria-label={name}
      title={`${bar.label} \u00b7 ${plural(bar.matchSources, 'source')} of ${bar.sources}${
        share !== null ? ` \u00b7 ${Math.round(share * 100)}% of the selection` : ''
      }`}
      data-testid="facet-bar"
      data-field={field.key}
      data-value={bar.value}
      data-role={bar.role}
      onClick={onToggle}
    >
      <span className="sp-flt-row__label">{bar.label}</span>
      <span className="sp-flt-row__track" aria-hidden="true">
        <span className="sp-flt-row__total" style={{ width: `${pct(bar.total, max)}%` }} />
        <span className="sp-flt-row__match" style={{ width: `${pct(bar.match, max)}%` }} />
        {share !== null ? (
          <span
            className="sp-flt-row__share"
            data-testid="facet-share"
            style={{ width: `${Math.max(share * 100, share > 0 ? 3 : 0)}%` }}
          />
        ) : null}
      </span>
      <span className="sp-flt-row__n" aria-hidden="true">
        {bar.match}
      </span>
    </button>
  );
}

function FieldChart({
  facets,
  field,
  filters,
  counts,
  selection,
  onChange,
}: {
  facets: Facets;
  field: FacetField;
  filters: FilterState;
  counts: ReadonlyMap<string, number>;
  selection?: FilterSelection | null;
  onChange(next: FilterState): void;
}) {
  const bars = useMemo(
    () => barsFor(facets, filters, field, counts, selection?.sourceIds),
    [facets, filters, field, counts, selection],
  );
  const max = Math.max(1, ...bars.map((b) => b.total));
  const chosen = (filters[field.key] ?? []).length;
  return (
    <section
      className="sp-flt-field"
      aria-label={field.label}
      data-testid="facet-field"
      data-field={field.key}
    >
      <header className="sp-flt-field__head">
        <h4
          className="sp-flt-field__title t-label"
          title={field.multi ? 'A source can have several' : undefined}
        >
          {field.label}
        </h4>
        {chosen > 0 ? (
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Clear ${field.label}`}
            data-testid="facet-clear-field"
            onClick={() => onChange(clearField(filters, field.key))}
          >
            Clear
          </Button>
        ) : null}
      </header>
      <div className="sp-flt-field__rows">
        {bars.map((b) => (
          <BarRow
            key={b.value}
            field={field}
            bar={b}
            max={max}
            selectionSize={selection?.sourceIds.length ?? 0}
            onToggle={() => onChange(toggleValue(filters, field.key, b.value))}
          />
        ))}
      </div>
    </section>
  );
}

/**
 * The Filters panel: one small bar chart per source field. A faint bar is every passage with the value, the solid bar
 * the passages that also pass the other fields' filters. Click a bar to choose it (values of one field combine with
 * OR, fields with AND). The map dims what the filter leaves out and the next query searches only what is left.
 */
export function FiltersPanel(p: FiltersPanelProps) {
  const bodyId = useId();
  const [showAll, setShowAll] = useState(false);
  const { facets } = p;
  const counts = useMemo(
    () => (facets ? chunkCountsOf(facets) : new Map<string, number>()),
    [facets],
  );
  const active = isActive(p.filters);
  const match = useMemo(
    () => (facets && active ? passagesIn(facets, matchingSources(facets, p.filters)) : null),
    [facets, p.filters, active],
  );
  const fields = facets?.fields ?? [];
  const shown = showAll ? fields : fields.slice(0, 6);
  const summary = !facets
    ? ''
    : active
      ? `${plural(match ?? 0, 'passage')} of ${facets.passage_count} match`
      : `${plural(facets.source_count, 'source')}, ${plural(facets.passage_count, 'passage')}`;
  return (
    <section
      className="sp-flt"
      aria-label="Filters"
      data-testid="filters"
      data-open={p.open || undefined}
    >
      <div className="sp-flt__head">
        <button
          type="button"
          className="sp-flt__toggle"
          aria-expanded={p.open}
          aria-controls={bodyId}
          data-testid="filters-toggle"
          onClick={() => p.onOpenChange(!p.open)}
        >
          <Icon name={p.open ? 'chevron-down' : 'chevron-right'} size={16} />
          <Icon name="filter" size={16} />
          <span className="t-label">Filters</span>
          {active ? (
            <span className="sp-flt__count" data-testid="filters-count">
              {valueCount(p.filters)}
            </span>
          ) : null}
        </button>
        <span className="sp-flt__summary t-meta" role="status" data-testid="filters-summary">
          {summary}
        </span>
        {active ? (
          <Button
            size="sm"
            variant="ghost"
            data-testid="filters-clear"
            onClick={() => p.onChange({})}
          >
            Clear all
          </Button>
        ) : null}
      </div>
      {p.extra ? (
        <div className="sp-flt__extra" data-testid="filters-extra">
          {p.extra}
        </div>
      ) : null}
      {p.open
        ? withHost(
            p.bodyHost,
            <div className="sp-flt__body" id={bodyId}>
              {p.loading && !facets ? (
                <div className="sp-flt__state" role="status">
                  <Skeleton height={12} width="60%" />
                </div>
              ) : p.error ? (
                <div className="sp-flt__state">
                  <ErrorState message={p.error} onRetry={p.onRetry} />
                </div>
              ) : !facets || fields.length === 0 ? (
                <p className="sp-flt__empty t-meta" data-testid="filters-empty">
                  No source in this database has an author, a tag or any metadata yet. Add some on
                  the Sources screen and the charts appear here.
                </p>
              ) : (
                <>
                  {p.selection ? (
                    <p className="sp-flt__sel t-meta" data-testid="filters-selection">
                      The accent line in each bar is the share of {p.selection.label}.
                    </p>
                  ) : null}
                  <div className="sp-flt__grid">
                    {shown.map((f) => (
                      <FieldChart
                        key={f.key}
                        facets={facets}
                        field={f}
                        filters={p.filters}
                        counts={counts}
                        selection={p.selection}
                        onChange={p.onChange}
                      />
                    ))}
                  </div>
                  {fields.length > 6 ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      data-testid="filters-more"
                      onClick={() => setShowAll((v) => !v)}
                    >
                      {showAll ? 'Show fewer fields' : `Show all ${fields.length} fields`}
                    </Button>
                  ) : null}
                </>
              )}
            </div>,
          )
        : null}
    </section>
  );
}
