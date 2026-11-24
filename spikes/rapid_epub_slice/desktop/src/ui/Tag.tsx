import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Icon } from './icons';
import { ContextMenu } from './Menu';
import type { MenuAction } from './Menu';
import { Button } from './Button';
import { AnchoredPopover } from './Popover';
import { cx } from './cx';
import { RISO_INK_BY_ID } from './riso';

export interface TagData {
  id: string;
  label: string;
  /** Registry colour: `#hex` or a riso ink id. */
  color?: string;
}

export function tagColor(color: string | undefined): string {
  if (!color) return 'var(--ink-3)';
  return RISO_INK_BY_ID[color]?.hex ?? color;
}

export type RenameScope = 'everywhere' | 'here';

export interface TagProps {
  tag: TagData;
  /** Remove from this record. */
  onRemove?: (tag: TagData) => void;
  /** Rename on double-click. The user picks whether it applies everywhere or only here. */
  onRename?: (tag: TagData, nextLabel: string, scope: RenameScope) => void;
  /** Context menu (Rename, Change colour, Merge, Delete...). */
  actions?: readonly MenuAction[];
  onAction?: (id: string, tag: TagData) => void;
  size?: 'sm' | 'md';
  className?: string;
}

export function Tag({
  tag,
  onRemove,
  onRename,
  actions,
  onAction,
  size = 'md',
  className,
}: TagProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(tag.label);
  const [asking, setAsking] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const colour = tagColor(tag.color);

  useEffect(() => {
    if (editing) {
      input.current?.focus();
      input.current?.select();
    }
  }, [editing]);

  const finish = (apply: boolean) => {
    const next = draft.trim();
    setEditing(false);
    if (apply && next && next !== tag.label) setAsking(true);
    else setDraft(tag.label);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      finish(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      finish(false);
    }
  };
  const choose = (scope: RenameScope) => {
    setAsking(false);
    onRename?.(tag, draft.trim(), scope);
  };

  const chip = (
    <span
      className={cx('sp-tag', `sp-tag--${size}`, className)}
      style={{ ['--tag' as string]: colour }}
      onDoubleClick={() => onRename && !editing && (setDraft(tag.label), setEditing(true))}
    >
      <span className="sp-tag__dot" aria-hidden="true" />
      {editing ? (
        <input
          ref={input}
          className="sp-tag__input"
          aria-label={`Rename tag ${tag.label}`}
          value={draft}
          size={Math.max(4, draft.length)}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
          onBlur={() => finish(true)}
        />
      ) : (
        <span className="sp-tag__label">{tag.label}</span>
      )}
      {onRemove ? (
        <button
          type="button"
          className="sp-tag__remove"
          aria-label={`Remove tag ${tag.label}`}
          onClick={() => onRemove(tag)}
        >
          <Icon name="close" size={14} />
        </button>
      ) : null}
    </span>
  );

  const withMenu =
    actions && actions.length ? (
      <ContextMenu actions={actions} onAction={(id) => onAction?.(id, tag)}>
        {chip}
      </ContextMenu>
    ) : (
      chip
    );

  if (!onRename) return withMenu;
  return (
    <AnchoredPopover
      open={asking}
      onOpenChange={(o) => {
        setAsking(o);
        if (!o) setDraft(tag.label);
      }}
      label={`Rename ${tag.label}`}
      anchor={<span className="sp-tag__anchor">{withMenu}</span>}
    >
      <div className="sp-tag__ask">
        <p className="sp-tag__ask-title">
          Rename “{tag.label}” to “{draft.trim()}”
        </p>
        <div className="sp-tag__ask-actions">
          <Button size="sm" variant="primary" onClick={() => choose('everywhere')}>
            Rename everywhere
          </Button>
          <Button size="sm" variant="secondary" onClick={() => choose('here')}>
            Only here
          </Button>
        </div>
      </div>
    </AnchoredPopover>
  );
}
