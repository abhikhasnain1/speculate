import type { ColourScheme } from './colourScheme';
import './filters.css';

/**
 * The legend of a map coloured by a source field: every value with its colour and its passage count. A value is a button:
 * clicking it applies it as a filter (the same state as the Filters panel), and clicking it again takes it off.
 */
export function FieldLegend({
  scheme,
  chosen,
  onPick,
}: {
  scheme: ColourScheme;
  /** The values of this field that are chosen in the filter. */
  chosen: readonly string[];
  onPick(value: string): void;
}) {
  return (
    <div className="sp-flt-legend-wrap" data-testid="field-legend" data-field={scheme.key}>
      <ul className="sp-flt-legend" aria-label={`${scheme.label}: colours`}>
        {scheme.entries.map((e) => (
          <li key={e.value}>
            <button
              type="button"
              className="sp-flt-legend__item"
              aria-pressed={scheme.filterKey ? chosen.includes(e.value) : undefined}
              disabled={!scheme.filterKey}
              title={`${e.label}: ${e.count} passages from ${e.sources} ${e.sources === 1 ? 'source' : 'sources'}.${scheme.filterKey ? ' Click to filter by it.' : ''}`}
              data-testid="legend-value"
              data-value={e.value}
              onClick={() => onPick(e.value)}
            >
              <span
                className="sp-flt-legend__sw"
                style={{ background: e.colour }}
                aria-hidden="true"
              />
              <span className="sp-flt-legend__name">{e.label}</span>
              <span className="sp-flt-legend__n">{e.count}</span>
            </button>
          </li>
        ))}
      </ul>
      {scheme.multi ? (
        <p className="sp-flt-legend__title">
          A source with several values takes the colour of its first.
        </p>
      ) : null}
    </div>
  );
}
