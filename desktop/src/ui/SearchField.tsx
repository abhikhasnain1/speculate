import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { InputHTMLAttributes } from 'react';
import { Icon } from './icons';
import { IconButton } from './IconButton';
import { Kbd } from './Kbd';
import { cx } from './cx';

export interface SearchFieldProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'value' | 'onChange' | 'size'
> {
  value: string;
  onValueChange: (value: string) => void;
  /** Accessible name; defaults to the placeholder. */
  label?: string;
  /** Shortcut hint shown while empty. */
  shortcut?: string;
  /** Focus the field on this key chord (e.g. Ctrl+F). Defaults to Ctrl/Cmd+F when `bindShortcut` is set. */
  bindShortcut?: boolean;
  size?: 'sm' | 'md';
}

export const SearchField = forwardRef<HTMLInputElement, SearchFieldProps>(function SearchField(
  {
    value,
    onValueChange,
    label,
    shortcut = 'Mod+F',
    bindShortcut,
    size = 'md',
    className,
    placeholder = 'Search',
    ...rest
  },
  ref,
) {
  const inner = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => inner.current as HTMLInputElement);
  useEffect(() => {
    if (!bindShortcut) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        inner.current?.focus();
        inner.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [bindShortcut]);
  return (
    <div className={cx('sp-search', `sp-search--${size}`, className)}>
      <Icon name="search" size={16} className="sp-search__icon" />
      <input
        ref={inner}
        type="search"
        className="sp-search__input"
        value={value}
        placeholder={placeholder}
        aria-label={label ?? placeholder}
        onChange={(e) => onValueChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value) {
            e.preventDefault();
            e.stopPropagation();
            onValueChange('');
          }
        }}
        {...rest}
      />
      {value ? (
        <IconButton
          icon="close"
          label="Clear search"
          size="sm"
          onClick={() => {
            onValueChange('');
            inner.current?.focus();
          }}
        />
      ) : bindShortcut ? (
        <Kbd shortcut={shortcut} />
      ) : null}
    </div>
  );
});
