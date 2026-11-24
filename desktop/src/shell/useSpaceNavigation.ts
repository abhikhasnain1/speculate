import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, unwrap } from '../api/client';
import { useApi } from '../api/provider';
import { qk } from '../api/queries/keys';
import { navigate } from '../app/router';
import { findArticle } from '../features/wiki/articles';
import { isActivePath } from './nav';
import type { NavItem } from './nav';
import { resolveSpaceRoute } from './spaces';
import type { RouteTarget } from './spaces';

/**
 * Go to a space (rail click, "Go to ..." command, Ctrl+1 to 9): the route the person last had there, or the
 * space's home when the item that route pointed at is gone. Already in the space: go to its home.
 */
export function useSpaceNavigation(): (item: NavItem, currentPath?: string) => Promise<void> {
  const api = useApi();
  const qc = useQueryClient();
  const exists = useCallback(
    async (t: RouteTarget): Promise<boolean> => {
      if (t.kind === 'wiki') return findArticle(t.id) !== undefined;
      try {
        switch (t.kind) {
          case 'text': {
            const text = await qc.fetchQuery({
              queryKey: qk.texts.detail(t.id),
              queryFn: async () => unwrap(await api.getText(t.id)).text,
            });
            return !text.deleted_at;
          }
          case 'zine': {
            const zine = await qc.fetchQuery({
              queryKey: qk.zines.detail(t.id),
              queryFn: async () => unwrap(await api.getZine(t.id)).zine,
            });
            return !zine.deleted_at;
          }
          case 'db': {
            const db = await qc.fetchQuery({
              queryKey: qk.databases.detail(t.id),
              queryFn: async () => unwrap(await api.getDatabase(t.id)).database,
            });
            return !db.deleted_at;
          }
          case 'collection': {
            const c = await qc.fetchQuery({
              queryKey: qk.collections.detail(t.id),
              queryFn: async () => unwrap(await api.getCollection(t.id)).collection,
            });
            return !c.deleted_at;
          }
        }
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return false;
        throw e;
      }
    },
    [api, qc],
  );
  return useCallback(
    async (item, currentPath) => {
      // Already inside the space: the rail item is its way back to the space's home.
      if (currentPath !== undefined && isActivePath(item, currentPath)) {
        navigate(item.to);
        return;
      }
      const route = resolveSpaceRoute(item, exists);
      navigate(typeof route === 'string' ? route : await route);
    },
    [exists],
  );
}
