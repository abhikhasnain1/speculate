import type { Hit } from '../../../api/types';
import { Popover } from '../../../ui';
import { rankGradientCss, sourceLap, sourceSwatchCss } from '../lib/palette';
import type { LaneInfo } from './MapView2D';
import type { ColourBy } from '../lib/colourBy';
import { FieldLegend } from '../filters/FieldLegend';
import type { ColourScheme } from '../filters/colourScheme';
import { axisGradientCss, type Poles } from '../lib/axis3d';
import { useResolvedTheme } from '../lib/hooks';
import { rankColour } from '../lib/palette';
import { useMapStyle } from '../lib/useMapStyle';
import { ResultMarker, StateRing } from './ResultMarker';
import { LabelLegend, type LabelLegendData } from './LabelLegend';

const SHOWN = 6;

/** A sample of the real marker, so the legend shows exactly what the map draws. */
function Sample({ children, w = 30 }: { children: React.ReactNode; w?: number }) {
  return (
    <svg className="sp-obs-legend__mk" width={w} height={26} aria-hidden="true">
      {children}
    </svg>
  );
}

function Swatch({ lane }: { lane: number }) {
  const colours = useMapStyle().categories;
  const lap = sourceLap(lane, colours.length);
  return (
    <span
      className="sp-obs-legend__sw"
      style={{ background: sourceSwatchCss(lane, colours) }}
      data-lap={lap > 0 ? lap : undefined}
      aria-hidden="true"
    />
  );
}

/**
 * Legend for the viewer: what the colours mean (always with words), plus the faint and selected marks. Colours repeat
 * after twelve sources, so from the second lap on a swatch is striped, and every row carries the full title.
 */
export function Legend({
  colourBy,
  hits,
  lanes,
  view,
  poles,
  scheme,
  label,
  chosen = [],
  onPickValue,
}: {
  /** Colours by a saved label's score: its bands, with the colour and the passage count of each. */
  label?: LabelLegendData | null;
  /** Colours by a source field: its values with counts; a click on one applies it as a filter. */
  scheme?: ColourScheme | null;
  chosen?: readonly string[];
  onPickValue?(value: string): void;
  colourBy: ColourBy;
  hits: readonly Hit[];
  lanes: readonly LaneInfo[];
  view: '2d' | '3d';
  /** The two ends of an axis or arithmetic query: the faint points are tinted along them. */
  poles?: Poles | null;
}) {
  const shown = lanes.slice(0, SHOWN);
  const rest = lanes.length - shown.length;
  const theme = useResolvedTheme();
  const mapStyle = useMapStyle();
  const total = Math.max(hits.length, 2);
  return (
    <aside className="sp-obs-legend" aria-label="Legend" data-testid="legend">
      {label ? (
        <LabelLegend data={label} />
      ) : scheme ? (
        <FieldLegend scheme={scheme} chosen={chosen} onPick={(v) => onPickValue?.(v)} />
      ) : colourBy === 'rank' ? (
        <div className="sp-obs-legend__rank">
          <Sample>
            <ResultMarker
              x={15}
              y={13}
              rank={1}
              total={total}
              fill={rankColour(1, total, theme, mapStyle.stops)}
              numbered
            />
          </Sample>
          <span
            className="sp-obs-legend__bar"
            style={{ background: rankGradientCss(theme, mapStyle.stops) }}
            aria-hidden="true"
          />
          <Sample>
            <ResultMarker
              x={15}
              y={13}
              rank={total}
              total={total}
              fill={rankColour(total, total, theme, mapStyle.stops)}
              numbered
            />
          </Sample>
          <span className="sp-obs-legend__ends">
            <span>1 best</span>
            <span>{hits.length > 1 ? `${hits.length} last` : ''}</span>
          </span>
        </div>
      ) : (
        <ul className="sp-obs-legend__list">
          {shown.map((l) => (
            <li key={l.sourceId}>
              <Swatch lane={l.mapLane} />
              <span className="sp-obs-legend__name" title={l.title}>
                {l.title}
              </span>
              <span className="sp-obs-legend__n">{l.results}</span>
            </li>
          ))}
          {rest > 0 ? (
            <li className="sp-obs-legend__more">
              <Popover
                label="All sources"
                side="top"
                align="start"
                trigger={
                  <button
                    type="button"
                    className="sp-obs-legend__morebtn"
                    data-testid="legend-more"
                  >
                    + {rest} more
                  </button>
                }
              >
                <ul className="sp-obs-legend__all" data-testid="legend-all">
                  {lanes.map((l) => (
                    <li key={l.sourceId}>
                      <Swatch lane={l.mapLane} />
                      <span className="sp-obs-legend__name" title={l.title}>
                        {l.title}
                      </span>
                      <span className="sp-obs-legend__n">{l.results}</span>
                    </li>
                  ))}
                </ul>
              </Popover>
            </li>
          ) : null}
        </ul>
      )}
      {poles && colourBy === 'rank' ? (
        <div className="sp-obs-legend__axis" data-testid="legend-axis">
          <span
            className="sp-obs-legend__bar"
            style={{ background: axisGradientCss(mapStyle.axis) }}
            aria-hidden="true"
          />
          <span className="sp-obs-legend__ends">
            <span title={poles.negative}>{poles.negative}</span>
            <span title={poles.positive}>{poles.positive}</span>
          </span>
        </div>
      ) : null}
      <div className="sp-obs-legend__row" data-testid="legend-states">
        <Sample w={30}>
          <circle cx={15} cy={13} r={6} fill="var(--ink-3)" opacity={0.6} />
          <StateRing x={15} y={13} r={6} kind="hover" sample />
        </Sample>
        Hovered
        <Sample w={34}>
          <circle cx={17} cy={13} r={6} fill="var(--ink-3)" opacity={0.6} />
          <StateRing x={17} y={13} r={6} kind="selected" sample />
        </Sample>
        Selected
      </div>
      <div className="sp-obs-legend__row">
        <span className="sp-obs-legend__dot sp-obs-legend__dot--faint" aria-hidden="true" />
        {view === '3d'
          ? poles && colourBy === 'rank'
            ? 'Every passage, tinted along the axis'
            : 'Every passage'
          : 'Faint marks: every passage in the source'}
      </div>
    </aside>
  );
}
