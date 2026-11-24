import { useQuery } from '@tanstack/react-query';
import { unwrap } from '../../api/client';
import { useApi } from '../../api/provider';
import { qk } from '../../api/queries';

export interface ZineRef {
  id: string;
  title: string;
  variantIds: readonly string[];
}

/**
 * Which variants each zine uses. One cached query for the whole library: selecting a text reads from it instead of
 * fetching every zine again on every click. It sits under the zines key, so any zine or variant change refreshes it.
 */
export function useZineVariantRefs(enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: [...qk.zines.all, 'variant-refs'] as const,
    enabled,
    staleTime: 60_000,
    queryFn: async ({ signal }): Promise<ZineRef[]> => {
      const list = unwrap(await api.listZines('', { signal })).zines;
      return Promise.all(
        list.map(async (z) => {
          const full = unwrap(await api.getZine(z.id, { signal })).zine;
          return {
            id: z.id,
            title: z.title,
            variantIds: (full.references ?? [])
              .filter((r) => r.kind === 'variant')
              .map((r) => r.id),
          };
        }),
      );
    },
  });
}

/** The zines that use any of these variants, from the cached index. */
export function zinesUsing(refs: readonly ZineRef[] | undefined, variantIds: ReadonlySet<string>) {
  return (refs ?? [])
    .filter((z) => z.variantIds.some((v) => variantIds.has(v)))
    .map((z) => ({ id: z.id, title: z.title }));
}
