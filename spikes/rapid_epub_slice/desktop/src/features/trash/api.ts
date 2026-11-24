import { useMutation, useQueryClient } from '@tanstack/react-query';
import { unwrap } from '../../api/client';
import { useApi } from '../../api/provider';
import { invalidateEntity } from '../../api/queries';
import type { TrashKind } from '../../api/types';

export interface PurgeOut {
  kind: TrashKind;
  id: string;
  purged: boolean;
}
export interface EmptyTrashOut {
  purged: { kind: TrashKind; id: string; name: string }[];
  skipped: {
    kind: TrashKind;
    id: string;
    name: string;
    reason: string;
    /** What still depends on it (the engine names each one). */
    blockers?: { kind: string; id: string; name?: string }[];
  }[];
}

/** DELETE /v2/trash/{kind}/{id}: forever. 409 trash_item_in_use when something still depends on it. */
export function usePurgeTrash() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { kind: TrashKind; id: string }) =>
      unwrap(await api.client.request<PurgeOut>('DELETE', `/v2/trash/${v.kind}/${v.id}`)),
    onSuccess: () => invalidateEntity(qc, 'trash'),
  });
}

export function useEmptyTrash() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => unwrap(await api.client.request<EmptyTrashOut>('DELETE', '/v2/trash')),
    onSuccess: () => invalidateEntity(qc, 'trash'),
  });
}

type Blockers = { kind: string; id: string; name?: string }[] | undefined;

const BLOCKER_WORD: Record<string, string> = {
  variant: 'variant',
  group: 'group',
  db: 'database',
  collection: 'collection',
  text: 'text',
  zine: 'zine',
};

/** "variant “Draft 2 of Dusk”, group “Rain”": what keeps an item in the Trash, named. Empty when the engine named nothing. */
export function describeBlockers(blockers: Blockers, max = 2): string {
  const named = (blockers ?? []).filter((b) => b.name);
  if (named.length === 0) return '';
  const shown = named
    .slice(0, max)
    .map((b) => (b.kind === 'job' ? b.name! : `${BLOCKER_WORD[b.kind] ?? b.kind} “${b.name}”`));
  const more = named.length - shown.length;
  return more > 0 ? `${shown.join(', ')} and ${more} more` : shown.join(', ');
}

/** The kept items of an Empty trash, each with what depends on it. Shows three, then "and N more". */
export function describeKept(skipped: EmptyTrashOut['skipped'], max = 3): string {
  const parts = skipped.slice(0, max).map((s) => {
    const by = describeBlockers(s.blockers);
    return by ? `“${s.name}” (used by ${by})` : `“${s.name}”`;
  });
  const more = skipped.length - parts.length;
  return more > 0 ? `${parts.join('; ')}; and ${more} more` : parts.join('; ');
}
