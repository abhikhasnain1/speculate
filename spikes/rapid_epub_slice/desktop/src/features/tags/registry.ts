import { useMemo } from 'react';
import type { TagData } from '../../ui';
import { useTags } from './api';
import type { TagInfo } from './api';

export interface TagRegistry {
  tags: readonly TagInfo[];
  /** Registry entries as chip data (id and label are the tag name). */
  data: readonly TagData[];
  colorOf: (name: string) => string | undefined;
  toData: (name: string) => TagData;
  isLoading: boolean;
}

/** The tag registry as chip data, with display-case lookup that ignores case like the engine does. */
export function useTagRegistry(): TagRegistry {
  const q = useTags();
  return useMemo(() => {
    const tags = q.data ?? [];
    const byFold = new Map(tags.map((t) => [t.name.toLowerCase(), t]));
    const toData = (name: string): TagData => {
      const hit = byFold.get(name.toLowerCase());
      return { id: hit?.name ?? name, label: hit?.name ?? name, color: hit?.color ?? undefined };
    };
    return {
      tags,
      data: tags.map((t) => toData(t.name)),
      colorOf: (name) => byFold.get(name.toLowerCase())?.color ?? undefined,
      toData,
      isLoading: q.isLoading,
    };
  }, [q.data, q.isLoading]);
}

/** Case-insensitive de-duplicating add. */
export function addTag(tags: readonly string[], name: string): string[] {
  const n = name.trim();
  if (!n || tags.some((t) => t.toLowerCase() === n.toLowerCase())) return [...tags];
  return [...tags, n];
}
