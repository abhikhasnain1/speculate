import { createContext, useCallback, useContext, useMemo } from 'react';
import type { ReactNode } from 'react';
import { useProjects } from '../api/queries';
import type { Project, ProjectItemKind } from '../api/types';
import { prefsStore, usePrefs } from './prefs';

export interface ActiveProject {
  /** The active project, or null for "All of my library". */
  project: Project | null;
  projectId: string | null;
  /**
   * True when the active project narrows the library: it has at least one item. An empty project (a new one) filters
   * nothing, so the whole library stays visible while the user fills it. `project` is still set (chips, banners).
   */
  filtering: boolean;
  setProjectId: (id: string | null) => void;
  /** Ids of the project's items of one kind (trashed and missing ones excluded). Empty when no project is active. */
  itemIds: (kind: ProjectItemKind) => ReadonlySet<string>;
  /** True when the item is in the active project, or when no project is active. */
  includes: (kind: ProjectItemKind, id: string) => boolean;
  /** Filter a list down to the active project (identity when none is active). */
  filter: <T>(items: readonly T[], kind: ProjectItemKind, getId: (item: T) => string) => T[];
}

const NONE: ActiveProject = {
  project: null,
  projectId: null,
  filtering: false,
  setProjectId: (id) => prefsStore.set({ activeProjectId: id }),
  itemIds: () => new Set(),
  includes: () => true,
  filter: (items) => [...items],
};

const Ctx = createContext<ActiveProject>(NONE);

/** Provided by the shell. Library screens read it to add the removable "In project ▸ X" filter. */
export function ActiveProjectProvider({ children }: { children: ReactNode }) {
  const stored = usePrefs((p) => p.activeProjectId);
  const { data: projects } = useProjects();
  const project = useMemo(
    () => (stored ? (projects?.find((p) => p.id === stored && !p.deleted_at) ?? null) : null),
    [projects, stored],
  );
  const setProjectId = useCallback(
    (id: string | null) => prefsStore.set({ activeProjectId: id }),
    [],
  );
  const value = useMemo<ActiveProject>(() => {
    const itemIds = (kind: ProjectItemKind) =>
      new Set(
        project
          ? project.items
              .filter((i) => i.item_kind === kind && !i.trashed && !i.missing)
              .map((i) => i.item_id)
          : [],
      );
    const filtering = Boolean(project?.items.some((i) => !i.trashed && !i.missing));
    return {
      project,
      projectId: project?.id ?? null,
      filtering,
      setProjectId,
      itemIds,
      includes: (kind, id) => (filtering ? itemIds(kind).has(id) : true),
      filter: (items, kind, getId) => {
        if (!filtering) return [...items];
        const ids = itemIds(kind);
        return items.filter((i) => ids.has(getId(i)));
      },
    };
  }, [project, setProjectId]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useActiveProject(): ActiveProject {
  return useContext(Ctx);
}
