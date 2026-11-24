// Shared controls of the Effects drawer: a numeric field with its slider, and a collapsible section with a reset.
import * as RSl from '@radix-ui/react-slider';
import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { Icon, IconButton, cx } from '../../../ui';

const OPEN_KEY = 'speculate.effects.sections';

function loadOpen(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(OPEN_KEY);
    const v: unknown = raw ? JSON.parse(raw) : {};
    return v && typeof v === 'object' ? (v as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}
function saveOpen(map: Record<string, boolean>): void {
  try {
    localStorage.setItem(OPEN_KEY, JSON.stringify(map));
  } catch {
    /* storage blocked: sections simply start in their default state */
  }
}

export interface FxSectionProps {
  id: string;
  title: string;
  /** One quiet line under the title when collapsed or open. */
  summary?: string;
  defaultOpen?: boolean;
  /** Puts every control of the section back to its default. */
  onReset?: () => void;
  /** Why the section does nothing in this host (a Context frame that does not draw it): its controls are then disabled. */
  inert?: string;
  children: ReactNode;
}

/** A collapsible group of controls. Its open state is remembered; a reset button sits in its header. */
export function FxSection({
  id,
  title,
  summary,
  defaultOpen = false,
  onReset,
  inert,
  children,
}: FxSectionProps) {
  const [open, setOpen] = useState(() => loadOpen()[id] ?? defaultOpen);
  const bodyId = useId();
  const toggle = () => {
    const next = !open;
    setOpen(next);
    saveOpen({ ...loadOpen(), [id]: next });
  };
  return (
    <section className="cmp-fxs" data-section={id} data-open={open || undefined}>
      <div className="cmp-fxs__head">
        <button
          type="button"
          className="cmp-fxs__toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={toggle}
        >
          <Icon name={open ? 'chevron-down' : 'chevron-right'} size={16} />
          <span className="cmp-fxs__title">{title}</span>
          {summary ? <span className="cmp-fxs__summary">{summary}</span> : null}
        </button>
        {onReset ? (
          <IconButton
            icon="undo"
            size="sm"
            variant="ghost"
            label={`Reset ${title}`}
            onClick={onReset}
            disabled={Boolean(inert)}
          />
        ) : null}
      </div>
      <div id={bodyId} className="cmp-fxs__body" hidden={!open}>
        {inert ? (
          <>
            <p className="cmp-card__note" data-testid="fx-inert-note">
              {inert}
            </p>
            <fieldset className="cmp-fxs__inert" disabled>
              {children}
            </fieldset>
          </>
        ) : (
          children
        )}
      </div>
    </section>
  );
}

export interface FxFieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** Shown after the number ("px", "em", "%"). */
  unit?: string;
  /** Multiply for display and parsing (percent: 100). The stored value is unscaled. */
  scale?: number;
  /** Text for a value that means something else ("Auto" for 0). */
  special?: (value: number) => string | undefined;
  onChange: (value: number) => void;
  disabled?: boolean;
  /** Why the control does nothing for this style (shown as its tooltip). */
  disabledHint?: string;
}

function decimals(step: number): number {
  const s = String(step);
  return s.includes('.') ? s.length - s.indexOf('.') - 1 : 0;
}

/**
 * One parameter: its name, a number you can type into (arrow keys step it), and a slider. The slider and the number
 * are the same value, so either can be used. Values outside the limits are held at the limit.
 */
export function FxField({
  label,
  value,
  min,
  max,
  step,
  unit,
  scale = 1,
  special,
  onChange,
  disabled,
  disabledHint,
}: FxFieldProps) {
  const [typed, setTyped] = useState<string | null>(null);
  const places = decimals(step * scale);
  const shown = (v: number) =>
    (Math.round(v * scale * 10 ** places) / 10 ** places).toFixed(places);
  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const sp = special?.(value);
  const id = useId();
  return (
    <div
      className={cx('cmp-fxf', disabled && 'is-disabled')}
      title={disabled ? disabledHint : undefined}
      data-field={label}
    >
      <div className="cmp-fxf__head">
        <label className="cmp-fxf__label" htmlFor={id}>
          {label}
        </label>
        <span className="cmp-fxf__num">
          {sp ? <span className="cmp-fxf__special">{sp}</span> : null}
          <input
            id={id}
            className="cmp-fxf__input"
            type="number"
            inputMode="decimal"
            min={min * scale}
            max={max * scale}
            step={step * scale}
            disabled={disabled}
            value={typed ?? shown(value)}
            onChange={(e) => {
              setTyped(e.target.value);
              const n = Number.parseFloat(e.target.value);
              if (Number.isFinite(n)) onChange(clamp(n / scale));
            }}
            onBlur={() => setTyped(null)}
          />
          {unit ? (
            <span className="cmp-fxf__unit" aria-hidden="true">
              {unit}
            </span>
          ) : null}
        </span>
      </div>
      <RSl.Root
        className="sp-slider__root"
        value={[clamp(value)]}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onValueChange={(v) => {
          setTyped(null);
          onChange(v[0] ?? min);
        }}
      >
        <RSl.Track className="sp-slider__track">
          <RSl.Range className="sp-slider__range" />
        </RSl.Track>
        <RSl.Thumb className="sp-slider__thumb" aria-label={`${label} slider`} />
      </RSl.Root>
    </div>
  );
}
