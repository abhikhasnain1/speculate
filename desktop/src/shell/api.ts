// Endpoints the shared client does not wrap yet (S2.5 search and recents), written against its request helper.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { qs, unwrap } from '../api/client';
import { useApi } from '../api/provider';

export type SearchKind =
  'source' | 'collection' | 'db' | 'group' | 'text' | 'variant' | 'zine' | 'project';

export interface SearchResult {
  kind: string;
  id: string;
  title: string;
  subtitle?: string | null;
  matched: string[];
  score: number;
  snippet?: { text: string; match_start: number; match_end: number } | null;
  parent?: Record<string, string> | null;
}
export interface SearchPassage {
  db_id: string;
  db_title: string;
  chunk_id: string;
  source_id: string;
  source_title: string;
  score: number;
  text: string;
  model: string;
}
export interface SearchOut {
  q: string;
  results: SearchResult[];
  total?: number | null;
  passages: SearchPassage[];
  semantic: Record<string, unknown>;
}
export interface Recent {
  kind: string;
  id: string;
  name: string;
  opened_at: string;
  parent?: Record<string, string> | null;
}

export const shellKeys = {
  search: (q: string, kinds: string, semantic: boolean) =>
    ['shell', 'search', q, kinds, semantic] as const,
  recents: (limit: number) => ['shell', 'recents', limit] as const,
};

export function useSearch(
  q: string,
  opts: { kinds?: string; limit?: number; semantic?: boolean } = {},
) {
  const api = useApi();
  const term = q.trim();
  const semantic = opts.semantic ?? true;
  return useQuery({
    queryKey: shellKeys.search(term, opts.kinds ?? '', semantic),
    enabled: term.length > 0,
    queryFn: async ({ signal }) =>
      unwrap(
        await api.client.request<SearchOut>(
          'GET',
          `/v2/search${qs({ q: term, kinds: opts.kinds, limit: opts.limit ?? 30, semantic })}`,
          undefined,
          { signal },
        ),
      ),
    placeholderData: (prev) => prev,
  });
}

export function useRecents(limit = 8, enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: shellKeys.recents(limit),
    enabled,
    queryFn: async ({ signal }) =>
      unwrap(
        await api.client.request<{ recents: Recent[] }>(
          'GET',
          `/v2/recents${qs({ limit })}`,
          undefined,
          {
            signal,
          },
        ),
      ).recents,
  });
}

export function useRecordRecent() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { kind: string; id: string }) =>
      unwrap(await api.client.request<{ recent: Recent }>('POST', '/v2/recents', v)).recent,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['shell', 'recents'] }),
  });
}

/** Where an entity opens. */
export function routeFor(kind: string, id: string, parent?: Record<string, string> | null): string {
  switch (kind) {
    case 'source':
      return `/sources?open=${encodeURIComponent(id)}`;
    case 'collection':
      return `/collections?open=${encodeURIComponent(id)}`;
    case 'db':
      return `/observe/${encodeURIComponent(id)}`;
    case 'group': {
      const db = parent?.db_id ?? (parent?.kind === 'db' ? parent.id : undefined);
      return db ? `/observe/${encodeURIComponent(db)}` : '/observe';
    }
    case 'text':
      return `/compose/${encodeURIComponent(id)}`;
    case 'variant': {
      const text = parent?.text_id ?? (parent?.kind === 'text' ? parent.id : undefined);
      return text
        ? `/compose/${encodeURIComponent(text)}?variant=${encodeURIComponent(id)}`
        : '/texts';
    }
    case 'zine':
      return `/zines/${encodeURIComponent(id)}`;
    case 'project':
      return `/projects?open=${encodeURIComponent(id)}`;
    default:
      return '/';
  }
}

export const KIND_LABEL: Record<string, string> = {
  source: 'Sources',
  collection: 'Collections',
  db: 'Databases',
  group: 'Paragraph groups',
  text: 'Texts',
  variant: 'Variants',
  zine: 'Zines',
  project: 'Projects',
};
