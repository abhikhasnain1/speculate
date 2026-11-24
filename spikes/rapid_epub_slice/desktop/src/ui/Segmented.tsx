import * as TG from '@radix-ui/react-toggle-group';
import { Icon } from './icons';
import type { IconName } from './icons';
import { cx } from './cx';
import { Tooltip } from './Tooltip';

export interface SegmentedOption<T extends string = string> {
  value: T;
  label: string;
  icon?: IconName;
  /** Icon-only segments hide the text but keep it as the accessible name and tooltip. */
  iconOnly?: boolean;
  shortcut?: string;
  /** Disables just this segment. */
  disabled?: boolean;
  /** Hover text for a segment that shows its words (an icon-only segment already shows its label). */
  title?: string;
}

export interface SegmentedProps<T extends string = string> {
  value: T;
  onValueChange: (value: T) => void;
  options: readonly SegmentedOption<T>[];
  /** Accessible group name. */
  label: string;
  size?: 'sm' | 'md';
  /** Disables every segment (for example in a read-only view). */
  disabled?: boolean;
  className?: string;
}

export function Segmented<T extends string = string>({
  value,
  onValueChange,
  options,
  label,
  size = 'md',
  disabled,
  className,
}: SegmentedProps<T>) {
  return (
    <TG.Root
      type="single"
      value={value}
      onValueChange={(v) => {
        if (v) onValueChange(v as T); // a segmented control always has a selection
      }}
      aria-label={label}
      disabled={disabled}
      className={cx('sp-seg', `sp-seg--${size}`, className)}
    >
      {options.map((o) => {
        const item = (
          <TG.Item
            key={o.value}
            value={o.value}
            disabled={disabled || o.disabled}
            aria-label={o.iconOnly ? o.label : undefined}
            title={o.iconOnly ? undefined : o.title}
            className={cx('sp-seg__item', o.iconOnly && 'sp-seg__item--icon')}
          >
            {o.icon ? <Icon name={o.icon} size={size === 'sm' ? 16 : 18} /> : null}
            {o.iconOnly ? null : <span>{o.label}</span>}
          </TG.Item>
        );
        return o.iconOnly ? (
          <Tooltip key={o.value} content={o.label} shortcut={o.shortcut}>
            {item}
          </Tooltip>
        ) : (
          item
        );
      })}
    </TG.Root>
  );
}
