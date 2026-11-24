import { forwardRef, useId } from 'react';
import type { ButtonHTMLAttributes, MouseEvent, ReactNode } from 'react';
import { Icon } from './icons';
import type { IconName } from './icons';
import { cx } from './cx';
import { Tooltip } from './Tooltip';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'accent';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'disabled'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  iconRight?: IconName;
  loading?: boolean;
  shortcut?: string;
  /** A disabled control always says why. Setting this disables the button and shows the reason in a tooltip. */
  disabledReason?: string;
  /** Plain disabled, for the rare case that has no reason to give (e.g. while submitting). */
  disabled?: boolean;
  children?: ReactNode;
}

const ICON_PX: Record<ButtonSize, number> = { sm: 16, md: 18, lg: 20 };

/** `primary` is ink (library). `accent` is the riso-pink primary action in studio spaces. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'secondary',
    size = 'md',
    icon,
    iconRight,
    loading,
    shortcut,
    disabledReason,
    disabled,
    className,
    children,
    onClick,
    type = 'button',
    ...rest
  },
  ref,
) {
  const reasonId = useId();
  const blocked = Boolean(disabledReason) || Boolean(disabled) || Boolean(loading);
  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    if (blocked) {
      e.preventDefault();
      return;
    }
    onClick?.(e);
  };
  const button = (
    <button
      ref={ref}
      type={type}
      className={cx('sp-btn', `sp-btn--${variant}`, `sp-btn--${size}`, className)}
      aria-disabled={blocked || undefined}
      aria-busy={loading || undefined}
      aria-describedby={disabledReason ? reasonId : rest['aria-describedby']}
      data-loading={loading || undefined}
      onClick={handleClick}
      {...rest}
    >
      {icon ? <Icon name={icon} size={ICON_PX[size]} /> : null}
      {children != null ? <span className="sp-btn__label">{children}</span> : null}
      {iconRight ? <Icon name={iconRight} size={ICON_PX[size]} /> : null}
      {loading ? <span className="sp-btn__spinner" aria-hidden="true" /> : null}
      {disabledReason ? (
        <span id={reasonId} className="sp-sr-only">
          {disabledReason}
        </span>
      ) : null}
    </button>
  );
  if (disabledReason || shortcut) {
    return (
      <Tooltip
        content={disabledReason ? 'Unavailable' : (rest['aria-label'] ?? children)}
        shortcut={shortcut}
        disabledReason={disabledReason}
      >
        {button}
      </Tooltip>
    );
  }
  return button;
});
