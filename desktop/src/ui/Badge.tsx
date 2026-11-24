import type { HTMLAttributes, ReactNode } from 'react';
import { Icon } from './icons';
import type { IconName } from './icons';
import { cx } from './cx';

export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'accent';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: Tone;
  children?: ReactNode;
}

export function Badge({ tone = 'neutral', className, children, ...rest }: BadgeProps) {
  return (
    <span className={cx('sp-badge', `sp-badge--${tone}`, className)} {...rest}>
      {children}
    </span>
  );
}

const TONE_ICON: Record<Tone, IconName | undefined> = {
  neutral: undefined,
  success: 'success',
  warning: 'warning',
  danger: 'error',
  info: 'info',
  accent: 'sparkles',
};

export interface StatusBadgeProps extends Omit<BadgeProps, 'children'> {
  label: string;
  icon?: IconName | false;
  /** A busy status shows a spinner dot instead of an icon. */
  busy?: boolean;
}

/** A status is never colour alone: every badge carries an icon (or spinner) and a word. */
export function StatusBadge({ tone = 'neutral', label, icon, busy, ...rest }: StatusBadgeProps) {
  const name = icon === false ? undefined : (icon ?? TONE_ICON[tone]);
  return (
    <Badge tone={tone} {...rest}>
      {busy ? (
        <span className="sp-badge__spinner" aria-hidden="true" />
      ) : name ? (
        <Icon name={name} size={14} />
      ) : (
        <span className="sp-badge__dot" aria-hidden="true" />
      )}
      {label}
    </Badge>
  );
}
