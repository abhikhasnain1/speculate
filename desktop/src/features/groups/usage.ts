import { useQuery, useQueryClient } from '@tanstack/react-query';
import { unwrap } from '../../api/client';
import { useApi } from '../../api/provider';
import { qk, useTexts } from '../../api/queries';

export interface GroupUse {
  variantId: string;
  variantName: string;
  textId: string;
  textTitle: string;
}

/**
 * Which variants were made from each paragraph group. The engine has no "variants of this group" endpoint, so this is
 * derived from the variants' `group_id`, reading each text's detail once (through the same cache the Texts screen
 * uses) and keeping the result for a minute. It sits under the variants key, so any variant or group change refreshes
 * it. Pass `enabled` false until a group is actually looking at it.
 */
export function useGroupUsage(enabled: boolean) {
  const api = useApi();
  const qc = useQueryClient();
  const texts = useTexts();
  const withVariants = (texts.data ?? []).filter((t) => (t.variant_count ?? 0) > 0);
  return useQuery({
    queryKey: [
      ...qk.variants.all,
      'by-group',
      withVariants.map((t) => `${t.id}:${t.variant_count}`),
    ],
    enabled: enabled && texts.isSuccess,
    staleTime: 60_000,
    queryFn: async ({ signal }): Promise<Record<string, GroupUse[]>> => {
      const details = await Promise.all(
        withVariants.map((t) =>
          qc.fetchQuery({
            queryKey: qk.texts.detail(t.id),
            staleTime: 30_000,
            queryFn: async () => unwrap(await api.getText(t.id, { signal })).text,
          }),
        ),
      );
      const out: Record<string, GroupUse[]> = {};
      for (const d of details)
        for (const v of d.variants) {
          if (!v.group_id) continue;
          (out[v.group_id] ??= []).push({
            variantId: v.id,
            variantName: v.name,
            textId: d.id,
            textTitle: d.title,
          });
        }
      return out;
    },
  });
}
