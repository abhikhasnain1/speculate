import { useId } from 'react';
import type { ReactNode } from 'react';
import { cx } from './cx';

export interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  /** Visible label; also the accessible name. */
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  className?: string;
}

export function Switch({
  checked,
  onCheckedChange,
  label,
  description,
  disabled,
  className,
}: SwitchProps) {
  const id = useId();
  return (
    <div className={cx('sp-switch', className)}>
      <button
        type="button"
        role="switch"
        id={id}
        aria-checked={checked}
        aria-labelledby={`${id}-l`}
        aria-describedby={description ? `${id}-d` : undefined}
        disabled={disabled}
        className="sp-switch__track"
        onClick={() => onCheckedChange(!checked)}
      >
        <span className="sp-switch__thumb" />
      </button>
      <span className="sp-switch__text">
        <label id={`${id}-l`} htmlFor={id} className="sp-switch__label">
          {label}
        </label>
        {description ? (
          <span id={`${id}-d`} className="t-meta">
            {description}
          </span>
        ) : null}
      </span>
    </div>
  );
}
