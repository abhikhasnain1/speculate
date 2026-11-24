// A number box with a unit, for the inspector and the Properties panel: commits on Enter or blur, Escape cancels,
// and tabbing through changes nothing.
import { useEffect, useRef, useState } from 'react';
import { mmLabel } from '../model';

/** An angle as the equivalent one in (-180, 180]: 190 becomes -170. */
export function wrapDegrees(n: number): number {
  const r = ((n % 360) + 360) % 360;
  return r > 180 ? r - 360 : r;
}

export function NumField({
  label,
  value,
  onCommit,
  min,
  max,
  step = 0.1,
  unit = 'mm',
  disabled = false,
  normalize,
}: {
  label: string;
  value: number;
  onCommit: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  disabled?: boolean;
  /** Replaces clamping: maps any number to its equivalent in range (rotation wraps instead of stopping at 180). */
  normalize?: (n: number) => number;
}) {
  const [text, setText] = useState(mmLabel(value));
  useEffect(() => setText(mmLabel(value)), [value]);
  const cancelled = useRef(false);
  const commit = () => {
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    // Tabbing through a field changes nothing: only an edited number is a change.
    if (text === mmLabel(value)) return;
    const n = Number.parseFloat(text);
    if (!Number.isFinite(n)) {
      setText(mmLabel(value));
      return;
    }
    const next = normalize
      ? normalize(n)
      : Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));
    setText(mmLabel(next));
    if (mmLabel(next) !== mmLabel(value)) onCommit(next);
  };
  return (
    <label className="studio-num">
      <span>{label}</span>
      <input
        disabled={disabled}
        type="number"
        value={text}
        step={step}
        min={min}
        max={max}
        aria-label={`${label} (${unit})`}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            // Cancel: put the old number back and leave the field without committing.
            cancelled.current = true;
            setText(mmLabel(value));
            (e.target as HTMLInputElement).blur();
          }
          e.stopPropagation();
        }}
      />
      <span className="studio-num__unit" aria-hidden="true">
        {unit === 'degrees' ? '°' : unit}
      </span>
    </label>
  );
}
