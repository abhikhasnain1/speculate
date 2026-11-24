import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Popover, Segmented, Tag } from '../../ui';
import type { HeaderFilterChip } from '../../ui';
import { useTags } from './api';
import { useTagRegistry } from './registry';

export type TagMode = 'or' | 'and';

export interface TagFilterState {
  selected: readonly string[];
  mode: TagMode;
  toggle: (name: string) => void;
  setMode: (m: TagMode) => void;
  clear: () => void;
  /** True when a record with these tags passes the filter. */
  matches: (tags: readonly string[]) => boolean;
  /** One removable header chip per active tag, so a filter is never invisible. */
  chips: readonly HeaderFilterChip[];
}

/**
 * Multi-tag filter state: Any (OR) keeps records with at least one chosen tag, All (AND) needs every one. A tag that
 * is deleted or renamed leaves the selection, so it cannot keep filtering a list with no way to see or clear it.
 */
export function useTagFilter(): TagFilterState {
  const registry = useTags();
  const [selected, setSelected] = useState<string[]>([]);
  const known = registry.isSuccess ? registry.data : undefined;
  useEffect(() => {
    if (!known) return;
    const live = new Set(known.map((t) => t.name.toLowerCase()));
    setSelected((s) =>
      s.every((t) => live.has(t.toLowerCase())) ? s : s.filter((t) => live.has(t.toLowerCase())),
    );
  }, [known, selected]);
  const [mode, setMode] = useState<TagMode>('or');
  const toggle = useCallback(
    (name: string) =>
      setSelected((s) => (s.includes(name) ? s.filter((x) => x !== name) : [...s, name])),
    [],
  );
  const clear = useCallback(() => setSelected([]), []);
  const matches = useCallback(
    (tags: readonly string[]) => {
      if (selected.length === 0) return true;
      const have = new Set(tags.map((t) => t.toLowerCase()));
      const want = selected.map((t) => t.toLowerCase());
      return mode === 'and' ? want.every((t) => have.has(t)) : want.some((t) => have.has(t));
    },
    [selected, mode],
  );
  const chips = useMemo<HeaderFilterChip[]>(
    () =>
      selected.map((name) => ({
        id: `tag:${name}`,
        label: `Tag ▸ ${name}`,
        active: true,
        onToggle: () => toggle(name),
      })),
    [selected, toggle],
  );
  return useMemo(
    () => ({ selected, mode, toggle, setMode, clear, matches, chips }),
    [selected, mode, toggle, clear, matches, chips],
  );
}

export interface TagFilterProps {
  filter: TagFilterState;
  /** Tags in use on the current screen; only these are offered. Defaults to the whole registry. */
  available?: readonly string[];
}

/** The "Tags" button for a screen header: a popover with the tag list, Any/All and Clear. */
export function TagFilter({ filter, available }: TagFilterProps) {
  const registry = useTagRegistry();
  const names = useMemo(() => {
    const all = registry.tags.map((t) => t.name);
    const set = available ? new Set(available.map((a) => a.toLowerCase())) : null;
    return set ? all.filter((n) => set.has(n.toLowerCase())) : all;
  }, [registry.tags, available]);
  const n = filter.selected.length;
  return (
    <Popover
      label="Filter by tags"
      align="end"
      trigger={
        <Button size="md" variant={n ? 'secondary' : 'ghost'} icon="tag">
          {n ? `Tags (${n})` : 'Tags'}
        </Button>
      }
    >
      <div className="lib-tagfilter">
        <Segmented<TagMode>
          label="Match"
          size="sm"
          value={filter.mode}
          onValueChange={filter.setMode}
          options={[
            { value: 'or', label: 'Any' },
            { value: 'and', label: 'All' },
          ]}
        />
        {names.length === 0 ? (
          <p className="t-meta">No tags yet. Add tags to a record to filter by them.</p>
        ) : (
          <ul className="lib-tagfilter__list" aria-label="Tags">
            {names.map((name) => {
              const on = filter.selected.includes(name);
              return (
                <li key={name}>
                  <label className="lib-tagfilter__item">
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => filter.toggle(name)}
                      aria-label={name}
                    />
                    <Tag tag={registry.toData(name)} size="sm" />
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        <Button
          size="sm"
          variant="ghost"
          disabledReason={n === 0 ? 'No tags are chosen' : undefined}
          onClick={filter.clear}
        >
          Clear tags
        </Button>
      </div>
    </Popover>
  );
}

/** Tags used by a set of records, for TagFilter's `available`. */
export function tagsUsedBy(items: readonly { tags: readonly string[] }[]): string[] {
  const seen = new Map<string, string>();
  for (const it of items) for (const t of it.tags) seen.set(t.toLowerCase(), t);
  return [...seen.values()];
}
