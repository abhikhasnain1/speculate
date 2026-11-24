import * as RS from '@radix-ui/react-select';
import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';
import type { IconName } from './icons';
import { cx } from './cx';
import { usePortalContainer } from './theme';

export interface SelectOption {
  value: string;
  label: string;
  /** Optional second line under the label (database, query, counts). Shown in the menu only, one line with an ellipsis (it wraps when the Select has `wrap`). */
  description?: string;
  icon?: IconName;
  disabled?: boolean;
}

export interface SelectProps {
  value: string;
  onValueChange: (value: string) => void;
  options: readonly SelectOption[];
  /** Accessible name. */
  label: string;
  placeholder?: string;
  size?: 'sm' | 'md';
  disabled?: boolean;
  className?: string;
  /**
   * Long names wrap onto more lines (in the field and in the list) instead of ending in an ellipsis. Off by default, so
   * a screen that has not asked for it keeps its layout.
   */
  wrap?: boolean;
  /** Like `wrap`, for the list only: the field stays one line (a slot in a crowded toolbar) and its title shows the full name. */
  wrapList?: boolean;
}

export function Select({
  value,
  onValueChange,
  options,
  label,
  placeholder,
  size = 'md',
  disabled,
  className,
  wrap,
  wrapList,
}: SelectProps) {
  const container = usePortalContainer();
  const selected = options.find((o) => o.value === value);
  // The list is a popover: it closes when a choice is made, on Escape and on a click outside (R11 5.6). Owning the open
  // state makes the first two certain even while the screen behind is busy re-rendering after the choice.
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    // Radix closes on a press outside only from the pointer-up of the gesture that opened the list, which a press that
    // comes straight after the opening never reaches; any press outside the list and its field closes it here.
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (t && (contentRef.current?.contains(t) || triggerRef.current?.contains(t))) return;
      setOpen(false);
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onDown, true);
    };
  }, [open]);
  return (
    <RS.Root
      value={value}
      onValueChange={(v) => {
        setOpen(false);
        onValueChange(v);
      }}
      open={open}
      onOpenChange={setOpen}
      disabled={disabled}
    >
      <RS.Trigger
        ref={triggerRef}
        className={cx('sp-select', `sp-select--${size}`, wrap && 'sp-select--wrap', className)}
        aria-label={label}
        title={selected?.label}
      >
        <RS.Value placeholder={placeholder}>
          <span className="sp-select__value">{selected?.label}</span>
        </RS.Value>
        <RS.Icon className="sp-select__chev">
          <Icon name="chevrons-up-down" size={16} />
        </RS.Icon>
      </RS.Trigger>
      <RS.Portal container={container}>
        <RS.Content
          ref={contentRef}
          className={cx(
            'sp-menu sp-select__content',
            (wrap || wrapList) && 'sp-select__content--wrap',
          )}
          position="popper"
          sideOffset={6}
          collisionPadding={8}
        >
          <RS.Viewport>
            {options.map((o) => (
              <RS.Item
                key={o.value}
                value={o.value}
                disabled={o.disabled}
                textValue={o.label}
                className={cx('sp-menu__item', o.description && 'sp-select__item--two')}
                title={
                  o.description
                    ? `${o.label}
${o.description}`
                    : o.label
                }
              >
                <span className="sp-menu__icon">
                  {o.icon ? <Icon name={o.icon} size={16} /> : null}
                </span>
                <span className="sp-select__text">
                  <RS.ItemText>
                    <span className="sp-select__label">{o.label}</span>
                  </RS.ItemText>
                  {o.description ? <span className="sp-select__meta">{o.description}</span> : null}
                </span>
                <RS.ItemIndicator className="sp-select__check">
                  <Icon name="check" size={16} />
                </RS.ItemIndicator>
              </RS.Item>
            ))}
          </RS.Viewport>
        </RS.Content>
      </RS.Portal>
    </RS.Root>
  );
}
