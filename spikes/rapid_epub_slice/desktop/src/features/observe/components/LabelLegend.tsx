import '../labels.css';
import { LABEL_BANDS, ordinal } from '../lib/labels';

export interface LabelLegendData {
  name: string;
  /** One colour per band of {@link LABEL_BANDS}, from the lower half to the top 3 %. */
  colours: readonly string[];
  /** How many passages sit in each band. */
  counts: readonly number[];
  /** The colour of passages that are not scored (licence text), when there are any. */
  missing?: string;
  notScored: number;
  /** The slider's threshold, when it is on: the passages below it are dimmed. */
  threshold: number;
}

/**
 * The legend of a map coloured by a saved label: each band of the ranking with its colour and passage count. The
 * words say it is a ranking within this database, not a probability.
 */
export function LabelLegend({ data }: { data: LabelLegendData }) {
  return (
    <div className="sp-lbl-legend" data-testid="label-legend" data-label={data.name}>
      <p className="sp-lbl-legend__title t-meta">
        Label {'“'}
        {data.name}
        {'”'}: rank among this database{'’'}s passages
      </p>
      <ul className="sp-lbl-legend__list" aria-label={`${data.name}: colours`}>
        {LABEL_BANDS.map((b, i) => (
          <li key={b.name} className="sp-lbl-legend__item" data-testid="label-legend-band">
            <span
              className="sp-lbl-legend__sw"
              style={{ background: data.colours[i] }}
              aria-hidden="true"
            />
            <span className="sp-lbl-legend__name">{b.name}</span>
            <span className="sp-lbl-legend__n">{data.counts[i] ?? 0}</span>
          </li>
        ))}
        {data.notScored > 0 && data.missing ? (
          <li className="sp-lbl-legend__item">
            <span
              className="sp-lbl-legend__sw"
              style={{ background: data.missing }}
              aria-hidden="true"
            />
            <span className="sp-lbl-legend__name">Not scored</span>
            <span className="sp-lbl-legend__n">{data.notScored}</span>
          </li>
        ) : null}
      </ul>
      {data.threshold > 0 ? (
        <p className="sp-lbl-legend__note t-meta">
          Passages under the {ordinal(data.threshold)} percentile are dimmed.
        </p>
      ) : null}
    </div>
  );
}
