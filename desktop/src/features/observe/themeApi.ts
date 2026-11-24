import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unwrap } from '../../api/client';
import { useApi } from '../../api/provider';
import type {
  SavedTheme,
  ThemeAxisWordsIn,
  ThemeAxisWordsOut,
  ThemeLeaveOneOutOut,
  ThemeSpec,
  ThemeVocabularyOut,
  ThemeWordBooksOut,
  ThemeWordPassagesIn,
  ThemeWordPassagesOut,
  ThemeWordsIn,
  ThemeWordsOut,
} from '../../api/types';
import { trackJob } from '../../shell/jobs';

/** Theme words hooks. Keys are prefixed `observe`, 'theme', and carry the database so a database change refetches. */
const key = (dbId: string, ...rest: unknown[]) => ['observe', 'theme', dbId, ...rest] as const;

/** The word list's state. Polls while it is being prepared, so the panel notices the moment it is ready. */
export function useThemeVocabulary(dbId: string | undefined, enabled = true) {
  const api = useApi();
  return useQuery<ThemeVocabularyOut>({
    queryKey: key(dbId ?? '', 'vocabulary'),
    enabled: Boolean(dbId) && enabled,
    staleTime: 10_000,
    refetchInterval: (q) => (q.state.data?.status === 'building' ? 1000 : false),
    queryFn: async ({ signal }) => unwrap(await api.getThemeVocabulary(dbId!, { signal })),
  });
}

/** Starts preparing the word list: a background job (shown in Jobs), tracked here until it finishes. */
export function useBuildVocabulary(dbId: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => unwrap(await api.buildThemeVocabulary(dbId)),
    onSuccess: ({ job }) => {
      trackJob(job.id);
      void qc.invalidateQueries({ queryKey: key(dbId, 'vocabulary') });
    },
  });
}

export function useSavedThemes(dbId: string | undefined) {
  const api = useApi();
  return useQuery<SavedTheme[]>({
    queryKey: key(dbId ?? '', 'saved'),
    enabled: Boolean(dbId),
    staleTime: 30_000,
    queryFn: async ({ signal }) => unwrap(await api.listThemes(dbId!, { signal })).themes,
  });
}

export function useSaveTheme(dbId: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id?: string; name: string; spec: Partial<ThemeSpec> }) =>
      v.id
        ? unwrap(await api.patchTheme(v.id, { name: v.name, spec: v.spec })).theme
        : unwrap(await api.createTheme(dbId, { name: v.name, spec: v.spec })).theme,
    onSuccess: () => void qc.invalidateQueries({ queryKey: key(dbId, 'saved') }),
  });
}

export function useDeleteTheme(dbId: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => unwrap(await api.deleteTheme(id)),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key(dbId, 'saved') }),
  });
}

/**
 * The three lists for a theme. `version` changes when the word list is (re)built, so the first list is asked again
 * once it can be answered. The previous lists stay on screen while new ones load.
 */
export function useThemeWords(
  dbId: string | undefined,
  input: ThemeWordsIn | null,
  version: string,
) {
  const api = useApi();
  return useQuery<ThemeWordsOut>({
    queryKey: key(dbId ?? '', 'words', input, version),
    enabled: Boolean(dbId && input),
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
    retry: false,
    queryFn: async ({ signal }) => unwrap(await api.getThemeWords(dbId!, input!, { signal })),
  });
}

export function useWordPassages(dbId: string | undefined, input: ThemeWordPassagesIn | null) {
  const api = useApi();
  return useQuery<ThemeWordPassagesOut>({
    queryKey: key(dbId ?? '', 'passages', input),
    enabled: Boolean(dbId && input),
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async ({ signal }) =>
      unwrap(await api.getThemeWordPassages(dbId!, input!, { signal })),
  });
}

export function useWordBooks(
  dbId: string | undefined,
  input: { theme?: Partial<ThemeSpec>; theme_id?: string; word: string } | null,
) {
  const api = useApi();
  return useQuery<ThemeWordBooksOut>({
    queryKey: key(dbId ?? '', 'books', input),
    enabled: Boolean(dbId && input),
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async ({ signal }) => unwrap(await api.getThemeWordBooks(dbId!, input!, { signal })),
  });
}

/** On demand only: pass null until the person asks (it re-embeds the passage once for every word). */
export function useLeaveOneOut(
  dbId: string | undefined,
  input: { theme?: Partial<ThemeSpec>; theme_id?: string; chunk_id: string } | null,
) {
  const api = useApi();
  return useQuery<ThemeLeaveOneOutOut>({
    queryKey: key(dbId ?? '', 'loo', input),
    enabled: Boolean(dbId && input),
    staleTime: 30 * 60_000,
    retry: false,
    queryFn: async ({ signal }) => unwrap(await api.getThemeLeaveOneOut(dbId!, input!, { signal })),
  });
}

export function useAxisWords(
  dbId: string | undefined,
  input: ThemeAxisWordsIn | null,
  version: string,
) {
  const api = useApi();
  return useQuery<ThemeAxisWordsOut>({
    queryKey: key(dbId ?? '', 'axis', input, version),
    enabled: Boolean(dbId && input),
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
    retry: false,
    queryFn: async ({ signal }) => unwrap(await api.getThemeAxisWords(dbId!, input!, { signal })),
  });
}
