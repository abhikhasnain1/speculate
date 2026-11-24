// "Duplicate" in the library: copies a zine with its pages. A second request for the same zine while the first is
// still running (a double-click) is ignored, so one click makes one copy.
import { useCallback, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from '../../../ui';
import { qk } from '../../../api/queries/keys';
import { joinActiveProject } from '../../../api/queries/joinProject';
import { useApi } from '../../../api/provider';
import { useZineEndpoints } from '../api';
import type { ZineV2 } from '../model';

export function useDuplicateZine(): (z: ZineV2) => Promise<void> {
  const ep = useZineEndpoints();
  const api = useApi();
  const qc = useQueryClient();
  const busy = useRef(new Set<string>());
  return useCallback(
    async (z) => {
      if (busy.current.has(z.id)) return;
      busy.current.add(z.id);
      try {
        const full = await ep.get(z.id);
        if (!full.ok) {
          toast({ tone: 'danger', title: 'Could not duplicate', description: full.error.message });
          return;
        }
        const src = full.data.zine;
        const r = await ep.create({
          title: `${src.title} copy`,
          description: src.description,
          format: src.format,
          page_size: src.page_size,
          ...(src.custom_mm ? { custom_mm: src.custom_mm } : {}),
          pages: src.pages,
          riso: src.riso,
          version: 2,
        });
        if (!r.ok) {
          toast({ tone: 'danger', title: 'Could not duplicate', description: r.error.message });
          return;
        }
        await joinActiveProject(api, qc, [{ kind: 'zine', id: r.data.zine.id }]);
        await qc.invalidateQueries({ queryKey: qk.zines.all });
        toast({ tone: 'success', title: `Duplicated “${src.title}”` });
      } catch (e) {
        toast({
          tone: 'danger',
          title: 'Could not duplicate',
          description: e instanceof Error ? e.message : undefined,
        });
      } finally {
        busy.current.delete(z.id);
      }
    },
    [ep, api, qc],
  );
}
