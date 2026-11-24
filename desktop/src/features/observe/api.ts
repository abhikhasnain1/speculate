import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { unwrap } from '../../api/client';
import { useApi } from '../../api/provider';
import type { QueryIn, QueryRun } from '../../api/types';

/**
 * Observe's own query hook. The shared `useQueryDatabase` has no placeholder, and Observe wants the previous
 * results to stay on screen while a new query (or a new N) is on its way. Keys are prefixed `observe`.
 */
export function useObserveQuery(
  dbId: string | undefined,
  input: QueryIn | null,
  /**
   * The explorer passes a token for the database as it is now (its size and model). Results are then kept for the whole
   * session: going back to a query that was run before shows its results at once, and they are fetched again only when
   * the database has changed under them (the token is part of the key).
   */
  version?: string,
) {
  const api = useApi();
  return useQuery<QueryRun>({
    queryKey: ['observe', 'query', dbId ?? '', input, ...(version === undefined ? [] : [version])],
    enabled: Boolean(dbId && input),
    staleTime: version === undefined ? 60_000 : Infinity,
    gcTime: version === undefined ? undefined : 60 * 60_000,
    placeholderData: (prev, prevQuery) =>
      prevQuery && prevQuery.queryKey[2] === (dbId ?? '') ? prev : undefined,
    queryFn: async ({ signal }) => unwrap(await api.queryDatabase(dbId!, input!, { signal })),
  });
}

export { keepPreviousData };

import { useQueryClient } from '@tanstack/react-query';
import type { CompareCellIn, CompareOut } from '../../api/types';
import { ApiError } from '../../api/client';
import { MAX_CELLS, indexOfDuplicate, letter, payloadOf, type CellConfig } from './lib/compare';
import { useObserveStore } from './store';

/** The compare result for the current cells; the previous grid stays on screen while a new one loads. */
export function useCompareResult(payloads: CompareCellIn[]) {
  const api = useApi();
  return useQuery<CompareOut>({
    queryKey: ['observe', 'compare', payloads],
    enabled: payloads.length > 0,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    queryFn: async () => unwrap(await api.compare(payloads)),
  });
}

export const limitMessage = `Compare holds up to ${MAX_CELLS} cells. Remove one first.`;

type AddResult = { ok: true } | { ok: false; error: string };

/** Why `cfg` cannot join `cells` right now, or '' when it can. */
function refusal(cells: readonly { cfg: CellConfig }[], cfg: CellConfig): string {
  if (cells.length >= MAX_CELLS) return limitMessage;
  const dup = indexOfDuplicate(cells, cfg);
  return dup >= 0 ? `That is already on the board as cell ${letter(dup)}.` : '';
}

/**
 * Adds a cell only when the engine accepts the whole set (so a refused cell is never kept). The accepted result
 * is put straight into the cache, so the board does not flash. The limit and duplicates are checked again after the
 * engine answers, because other adds can finish while this one waits.
 */
export function useAddCell() {
  const api = useApi();
  const qc = useQueryClient();
  return async (cfg: CellConfig): Promise<AddResult> => {
    const before = useObserveStore.getState().cells;
    const why = refusal(before, cfg);
    if (why) return { ok: false, error: why };
    const payloads = [...before.map((c) => payloadOf(c.cfg)), payloadOf(cfg)];
    let out: CompareOut;
    try {
      out = unwrap(await api.compare(payloads));
    } catch (e) {
      return {
        ok: false,
        error: e instanceof ApiError ? e.message : 'The cell could not be added.',
      };
    }
    const store = useObserveStore.getState();
    const late = refusal(store.cells, cfg);
    if (late) return { ok: false, error: late };
    const unchanged =
      store.cells.length === before.length && store.cells.every((c, i) => c.uid === before[i]!.uid);
    if (!store.addCell(cfg)) return { ok: false, error: limitMessage };
    if (unchanged) qc.setQueryData(['observe', 'compare', payloads], out);
    return { ok: true };
  };
}
