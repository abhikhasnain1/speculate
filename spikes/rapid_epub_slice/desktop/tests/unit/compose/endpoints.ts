import type { Api } from '../../../src/api';
import type { ChangedOut } from '../../../src/api/types';
import type { ApiResult } from '../../../src/api/client';
import type { FormatIn, PosChoice } from '../../../src/features/compose/api';

/** The Compose endpoints without React (the hook only wraps the client). */
export function useComposeEndpointsFor(api: Api) {
  const { client } = api;
  return {
    format: (id: string, body: FormatIn): Promise<ApiResult<ChangedOut>> =>
      client.request('POST', `/v2/variants/${id}/format`, body),
    revertAll: (id: string, rev: number): Promise<ApiResult<ChangedOut>> =>
      client.request('POST', `/v2/variants/${id}/revert`, { expected_revision: rev }),
    posOverride: (
      id: string,
      start: number,
      pos: PosChoice | null,
      rev?: number,
    ): Promise<ApiResult<ChangedOut>> =>
      client.request('PUT', `/v2/variants/${id}/pos-overrides`, {
        token_start: start,
        pos,
        ...(rev === undefined ? {} : { expected_revision: rev }),
      }),
  };
}
