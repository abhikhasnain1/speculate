import { regionColour, regionName, type RegionView } from '../lib/regions';
import { useMapStyle } from '../lib/useMapStyle';

const SHOWN = 6;

/** What the dot colours mean under "Colour: map region": the largest regions, each with its swatch and name. */
export function RegionLegend({ view }: { view: RegionView }) {
  const palette = useMapStyle().categories;
  const coarse = view.regions.filter((r) => r.level === 'coarse').sort((a, b) => b.size - a.size);
  const shown = coarse.slice(0, SHOWN);
  const rest = coarse.length - shown.length;
  return (
    <aside className="sp-obs-rgnlegend" aria-label="Region colours" data-testid="region-legend">
      {shown.map((r) => (
        <span key={r.id} className="sp-obs-rgnlegend__row">
          <span
            className="sp-obs-rgnlegend__swatch"
            style={{ background: regionColour(view, r.id, 'var(--ink-3)', palette) }}
            aria-hidden="true"
          />
          {regionName(r)}
        </span>
      ))}
      {rest > 0 ? <span className="sp-obs-rgnlegend__row">+{rest} more</span> : null}
    </aside>
  );
}
