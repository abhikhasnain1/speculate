import type { QueryClient } from '@tanstack/react-query';
import { qk } from './keys';

export type EntityKind =
  | 'source'
  | 'collection'
  | 'database'
  | 'job'
  | 'group'
  | 'text'
  | 'variant'
  | 'project'
  | 'zine'
  | 'trash';

/** Which cached families go stale when an entity of each kind changes (membership, titles, counts, trash...). */
const AFFECTED: Record<EntityKind, readonly (readonly string[])[]> = {
  source: [qk.sources.all, qk.collections.all, qk.databases.all, qk.projects.all, qk.trash()],
  collection: [qk.collections.all, qk.sources.all, qk.databases.all, qk.projects.all, qk.trash()],
  database: [qk.databases.all, qk.groups.all, qk.labels.all, qk.jobs.all, qk.projects.all, qk.trash()],
  job: [qk.jobs.all, qk.databases.all],
  group: [qk.groups.all, qk.variants.all, qk.texts.all, qk.projects.all, qk.zines.all, qk.trash()],
  text: [qk.texts.all, qk.projects.all, qk.trash()],
  variant: [qk.texts.all, qk.variants.all, qk.projects.all, qk.zines.all, qk.trash()],
  project: [qk.projects.all, qk.trash()],
  zine: [qk.zines.all, qk.projects.all, qk.trash()],
  trash: [
    qk.trash(),
    qk.sources.all,
    qk.collections.all,
    qk.databases.all,
    qk.groups.all,
    qk.labels.all,
    qk.texts.all,
    qk.variants.all,
    qk.projects.all,
    qk.zines.all,
  ],
};

const SHELL_KEY = ['shell'] as const;

/** Invalidate everything an entity change can affect. Returns when the active queries have refetched. */
export function invalidateEntity(qc: QueryClient, ...kinds: EntityKind[]): Promise<void> {
  const seen = new Set<string>();
  const tasks: Promise<void>[] = [];
  // The shell's search and recents list every kind of item, so any change (trash, restore, purge, rename) makes them stale.
  if (kinds.some((k) => k !== 'job')) {
    seen.add(JSON.stringify(SHELL_KEY));
    tasks.push(qc.invalidateQueries({ queryKey: SHELL_KEY }));
  }
  for (const kind of kinds) {
    for (const key of AFFECTED[kind]) {
      const id = JSON.stringify(key);
      if (seen.has(id)) continue;
      seen.add(id);
      tasks.push(qc.invalidateQueries({ queryKey: key as unknown as readonly unknown[] }));
    }
  }
  return Promise.all(tasks).then(() => undefined);
}

export function affectedKeys(kind: EntityKind): readonly (readonly string[])[] {
  return AFFECTED[kind];
}
