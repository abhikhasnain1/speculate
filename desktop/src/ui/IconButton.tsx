import { forwardRef, useId } from 'react';
import type { ButtonHTMLAttributes, MouseEvent } from 'react';
import { Icon } from './icons';
import type { IconName } from './icons';
import { cx } from './cx';
import { Tooltip } from './Tooltip';

export type IconButtonSize = 'sm' | 'md' | 'lg';
export type IconButtonVariant = 'ghost' | 'secondary' | 'accent' | 'danger';

/** Button frame in px: 24 is the minimum hit target, 32 is the standard for primary icon buttons. */
export const ICON_BUTTON_PX: Record<IconButtonSize, number> = { sm: 24, md: 32, lg: 40 };
export const ICON_BUTTON_ICON_PX: Record<IconButtonSize, number> = { sm: 16, md: 20, lg: 22 };

export interface IconButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'disabled' | 'aria-label' | 'children'
> {
  icon: IconName;
  /** Accessible name and tooltip text. Required. */
  label: string;
  size?: IconButtonSize;
  variant?: IconButtonVariant;
  shortcut?: string;
  /** Toggle state; renders aria-pressed. */
  pressed?: boolean;
  disabledReason?: string;
  disabled?: boolean;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  {
    icon,
    label,
    size = 'md',
    variant = 'ghost',
    shortcut,
    pressed,
    disabledReason,
    disabled,
    className,
    onClick,
    type = 'button',
    ...rest
  },
  ref,
) {
  const reasonId = useId();
  const blocked = Boolean(disabledReason) || Boolean(disabled);
  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    if (blocked) {
      e.preventDefault();
      return;
    }
    onClick?.(e);
  };
  const px = ICON_BUTTON_PX[size];
  return (
    <Tooltip content={label} shortcut={shortcut} disabledReason={disabledReason}>
      <button
        ref={ref}
        type={type}
        aria-label={label}
        aria-pressed={pressed}
        aria-disabled={blocked || undefined}
        aria-describedby={disabledReason ? reasonId : undefined}
        className={cx('sp-iconbtn', `sp-iconbtn--${variant}`, `sp-iconbtn--${size}`, className)}
        style={{ width: px, height: px }}
        data-size={size}
        onClick={handleClick}
        {...rest}
      >
        <Icon name={icon} size={ICON_BUTTON_ICON_PX[size]} />
        {disabledReason ? (
          <span id={reasonId} className="sp-sr-only">
            {disabledReason}
          </span>
        ) : null}
      </button>
    </Tooltip>
  );
});
