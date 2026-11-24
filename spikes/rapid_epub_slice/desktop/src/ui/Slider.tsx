import * as RSl from '@radix-ui/react-slider';
import { useId } from 'react';
import { cx } from './cx';

export interface SliderProps {
  value: number;
  onValueChange: (value: number) => void;
  /** Fires once when the user lets go (or finishes a keyboard change): the place for a preview or a save. */
  onValueCommit?: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Visible label and accessible name. */
  label: string;
  formatValue?: (value: number) => string;
  disabled?: boolean;
  className?: string;
}

export function Slider({
  value,
  onValueChange,
  onValueCommit,
  min = 0,
  max = 100,
  step = 1,
  label,
  formatValue,
  disabled,
  className,
}: SliderProps) {
  const id = useId();
  return (
    <div className={cx('sp-slider', className)}>
      <div className="sp-slider__head">
        <span id={id} className="sp-slider__label">
          {label}
        </span>
        <output className="sp-slider__value t-meta" aria-live="off">
          {formatValue ? formatValue(value) : value}
        </output>
      </div>
      <RSl.Root
        className="sp-slider__root"
        value={[value]}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onValueChange={(v) => onValueChange(v[0] ?? min)}
        onValueCommit={onValueCommit ? (v) => onValueCommit(v[0] ?? min) : undefined}
      >
        <RSl.Track className="sp-slider__track">
          <RSl.Range className="sp-slider__range" />
        </RSl.Track>
        <RSl.Thumb className="sp-slider__thumb" aria-labelledby={id} />
      </RSl.Root>
    </div>
  );
}
