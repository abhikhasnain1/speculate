// One colour panel for the whole studio. Free zines get the swatch picker; riso zines get ink + tint instead.
import { Popover, Slider, SwatchPicker, cx } from '../../../ui';
import type { Colour } from '../model';
import { isInk } from '../model';
import { catalogueMap, cssColour, describeColour, snapTint } from '../riso';
import { useRisoInks } from '../api';
import { useDoc } from '../store';
import { useMemo } from 'react';

interface Props {
  value: Colour | null | undefined;
  onChange: (c: Colour | null) => void;
  label: string;
  /** Offer a "none" choice. */
  allowNone?: boolean;
}

export function ColourPanel({ value, onChange, label, allowNone }: Props) {
  const riso = useDoc((s) => s.zine?.riso);
  const inks = useRisoInks().data;
  const cat = useMemo(() => catalogueMap(inks?.inks), [inks]);
  if (riso?.enabled) {
    const current = isInk(value) ? value : null;
    const tint = current?.tint ?? 100;
    return (
      <div className="studio-ink" role="group" aria-label={label}>
        <div className="studio-ink__row">
          {allowNone ? (
            <button
              type="button"
              className={cx(
                'studio-ink__sw studio-ink__sw--none',
                value === null || value === undefined ? 'is-on' : '',
              )}
              aria-label={`${label}: none`}
              aria-pressed={value === null || value === undefined}
              onClick={() => onChange(null)}
              title="None"
            />
          ) : null}
          {riso.inks.map((id) => (
            <button
              key={id}
              type="button"
              className={cx('studio-ink__sw', current?.ink === id && 'is-on')}
              style={{
                background: cssColour(
                  { ink: id, tint: 100 },
                  { riso: true, paper: riso.paper, cat },
                ),
              }}
              aria-label={`${label}: ${cat.get(id)?.name ?? id}`}
              aria-pressed={current?.ink === id}
              title={cat.get(id)?.name ?? id}
              onClick={() => onChange({ ink: id, tint: current?.tint ?? 100 })}
            />
          ))}
        </div>
        <Slider
          label={`${label} tint`}
          value={tint}
          min={0}
          max={100}
          step={5}
          disabled={!current}
          onValueChange={(v) => current && onChange({ ink: current.ink, tint: snapTint(v) })}
          formatValue={(v) => `${v}%`}
        />
        <Popover
          label="How it overprints"
          trigger={
            <button type="button" className="studio-link">
              How it overprints
            </button>
          }
        >
          <p className="studio-hint">
            Each ink prints as its own layer. Where two inks overlap they mix, like real ink: pink
            over blue goes deep purple. A lower tint prints as a coarser, lighter screen of the same
            ink.
          </p>
        </Popover>
      </div>
    );
  }
  const hex = typeof value === 'string' ? value : isInk(value) ? cssColour(value) : '#111111';
  return (
    <div className="studio-ink" role="group" aria-label={label}>
      <SwatchPicker value={hex} onChange={(h) => onChange(h)} label={label} />
      {allowNone ? (
        <button
          type="button"
          className="studio-link"
          onClick={() => onChange(null)}
          disabled={value === null || value === undefined}
        >
          No {label.toLowerCase()}
        </button>
      ) : null}
      <span className="studio-visually-hidden">{describeColour(value, cat)}</span>
    </div>
  );
}
