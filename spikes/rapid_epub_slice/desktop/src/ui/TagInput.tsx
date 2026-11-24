import { useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Tag, tagColor } from './Tag';
import type { TagData } from './Tag';
import { cx } from './cx';

export interface TagInputProps {
  value: readonly TagData[];
  onChange: (next: TagData[]) => void;
  /** The tag registry, used for autocomplete (with colour dots). */
  suggestions?: readonly TagData[];
  /** Called when the user enters a label that is not in the registry. Return the new tag (e.g. after the API call). */
  onCreate?: (label: string) => TagData;
  label?: string;
  placeholder?: string;
  className?: string;
}

/** Adds on Enter or comma, removes on Backspace, autocompletes from the registry with colour dots. */
export function TagInput({
  value,
  onChange,
  suggestions = [],
  onCreate,
  label = 'Add tag',
  placeholder = 'Add tag…',
  className,
}: TagInputProps) {
  const [text, setText] = useState('');
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState(false);
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);

  const matches = useMemo(() => {
    const q = text.trim().toLowerCase();
    const have = new Set(value.map((t) => t.id));
    return suggestions
      .filter((s) => !have.has(s.id) && (!q || s.label.toLowerCase().includes(q)))
      .slice(0, 8);
  }, [text, suggestions, value]);

  const add = (tag: TagData) => {
    onChange([...value, tag]);
    setText('');
    setActive(-1);
  };

  const commitText = () => {
    const raw = text.trim().replace(/,$/, '').trim();
    if (!raw) return;
    const existing =
      suggestions.find((s) => s.label.toLowerCase() === raw.toLowerCase()) ??
      value.find((s) => s.label.toLowerCase() === raw.toLowerCase());
    if (existing) {
      if (!value.some((v) => v.id === existing.id)) add(existing);
      else setText('');
      return;
    }
    add(onCreate ? onCreate(raw) : { id: `new:${raw.toLowerCase()}`, label: raw });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      if (active >= 0 && matches[active]) add(matches[active] as TagData);
      else commitText();
    } else if (e.key === 'Backspace' && !text && value.length) {
      onChange(value.slice(0, -1));
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(matches.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(-1, a - 1));
    } else if (e.key === 'Escape' && open) {
      e.stopPropagation();
      setOpen(false);
    }
  };

  const showList = open && matches.length > 0;
  return (
    <div className={cx('sp-taginput', className)} onClick={() => input.current?.focus()}>
      {value.map((t) => (
        <Tag key={t.id} tag={t} onRemove={(x) => onChange(value.filter((v) => v.id !== x.id))} />
      ))}
      <input
        ref={input}
        className="sp-taginput__input"
        role="combobox"
        aria-label={label}
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        placeholder={value.length ? '' : placeholder}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onKeyDown={onKeyDown}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          setOpen(false);
          commitText();
        }}
      />
      {showList ? (
        <ul id={listId} role="listbox" aria-label="Tag suggestions" className="sp-taginput__list">
          {matches.map((s, i) => (
            <li
              key={s.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className="sp-taginput__opt"
              onMouseDown={(e) => {
                e.preventDefault();
                add(s);
              }}
            >
              <span
                className="sp-tag__dot"
                style={{ background: tagColor(s.color) }}
                aria-hidden="true"
              />
              {s.label}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
