import { useState } from 'react';
import { Button, Popover, Tag, TagInput, toast, toastUndo } from '../../ui';
import type { MenuAction, TagData } from '../../ui';
import { useDeleteTag, usePatchTag, useRestoreTag } from './api';
import { addTag, useTagRegistry } from './registry';
import { openTagManager } from './store';

const TAG_ACTIONS: readonly MenuAction[] = [
  { id: 'manage', label: 'Manage tags…', icon: 'tag' },
  { id: 'delete', label: 'Delete tag everywhere', icon: 'trash', danger: true },
];

export interface EditableTagsProps {
  value: readonly string[];
  /** Persist the new list for this record. */
  onChange: (next: string[]) => void;
  /** Accessible name of the group, e.g. "Tags of Salt Atlas". */
  label?: string;
  size?: 'sm' | 'md';
}

/**
 * Chips that can be edited in place: add (with registry autocomplete), remove, double-click to rename (everywhere or
 * only on this record), a context menu to manage or delete the tag everywhere. Deleting everywhere offers Undo.
 */
export function EditableTags({ value, onChange, label = 'Tags', size = 'md' }: EditableTagsProps) {
  const registry = useTagRegistry();
  const patch = usePatchTag();
  const del = useDeleteTag();
  const restore = useRestoreTag();
  const [adding, setAdding] = useState(false);
  const chips: TagData[] = value.map((t) => registry.toData(t));

  const rename = async (tag: TagData, next: string, scope: 'everywhere' | 'here') => {
    if (scope === 'here') {
      onChange(
        addTag(
          value.filter((t) => t !== tag.label),
          next,
        ),
      );
      return;
    }
    try {
      const out = await patch.mutateAsync({ name: tag.label, fields: { name: next } });
      toast({
        title: out.merged
          ? `Merged “${tag.label}” into “${out.tag.name}”`
          : `Renamed to “${out.tag.name}”`,
        tone: 'success',
      });
    } catch (e) {
      toast({
        title: 'Could not rename the tag',
        description: (e as Error).message,
        tone: 'danger',
      });
    }
  };
  const onAction = async (id: string, tag: TagData) => {
    if (id === 'manage') openTagManager();
    if (id === 'delete') {
      try {
        const out = await del.mutateAsync(tag.label);
        toastUndo(`Deleted the tag “${tag.label}” from ${out.affected.length} items`, () =>
          restore.mutateAsync(tag.label),
        );
      } catch (e) {
        toast({
          title: 'Could not delete the tag',
          description: (e as Error).message,
          tone: 'danger',
        });
      }
    }
  };

  return (
    <div className="lib-tags" role="group" aria-label={label}>
      {chips.map((t) => (
        <Tag
          key={t.id}
          tag={t}
          size={size}
          onRemove={(x) => onChange(value.filter((v) => v !== x.label))}
          onRename={rename}
          actions={TAG_ACTIONS}
          onAction={onAction}
        />
      ))}
      <Popover
        open={adding}
        onOpenChange={setAdding}
        label="Add a tag"
        side="bottom"
        align="start"
        trigger={
          <Button size="sm" variant="ghost" icon="plus">
            Add tag
          </Button>
        }
      >
        <div className="lib-tags__add">
          <TagInput
            value={[]}
            suggestions={registry.data.filter(
              (s) => !value.some((v) => v.toLowerCase() === s.label.toLowerCase()),
            )}
            onCreate={(l) => registry.toData(l)}
            label="New tag"
            placeholder="Type a tag, press Enter"
            onChange={(next) => {
              const added = next[0];
              if (added) {
                onChange(addTag(value, added.label));
                setAdding(false);
              }
            }}
          />
        </div>
      </Popover>
    </div>
  );
}

/** Read-only chips for rows: all of them by default (they wrap); give `max` to show the first few, then "+n". */
export function TagChips({ tags, max = Infinity }: { tags: readonly string[]; max?: number }) {
  const registry = useTagRegistry();
  const shown = tags.slice(0, max);
  const more = tags.length - shown.length;
  return (
    <>
      {shown.map((t) => (
        <Tag key={t} tag={registry.toData(t)} size="sm" />
      ))}
      {more > 0 ? <span className="lib-more t-meta">+{more}</span> : null}
    </>
  );
}
