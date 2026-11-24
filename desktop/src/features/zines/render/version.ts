// Which version of a poem a frame shows. A frame stores the variant id and the revision it was placed at: a number pins
// that version (the engine can replay any revision), `null` follows the variant's latest. The canvas, thumbnails, the
// print route and the inspector all read it through here, so they cannot disagree.
import { useQuery } from '@tanstack/react-query';
import { unwrap, useApi, ApiError } from '../../compose/deps';
import type { Variant } from '../../compose/deps';
import { useVariantAt } from '../../../api/queries/compose';
import { qk } from '../../../api/queries/keys';

export interface FrameVersion {
  /** The snapshot to draw: the pinned revision, or the latest when the frame follows it. */
  variant: Variant | undefined;
  /** The variant's newest revision, once known. */
  latest: number | null;
  /** The variant's newest state, once known. */
  latestVariant: Variant | undefined;
  /** The frame is pinned and the variant has moved on. */
  outdated: boolean;
  /** The pinned version (or the whole variant) cannot be read: show a placeholder, never a blank. */
  missing: boolean;
  /** The variant itself is gone (deleted), so there is nothing to update to. */
  gone: boolean;
  loading: boolean;
  failed: boolean;
}

const isNotFound = (e: unknown): boolean =>
  e instanceof ApiError && (e.status === 404 || e.status === 422);

/**
 * The variant's current state. Shared by every frame that shows it, and with Compose: it reads the same cache entry
 * Compose writes on every save, so an edit there shows here at once instead of after the stale time.
 */
export function useLatestVariant(id: string | null) {
  const api = useApi();
  return useQuery({
    queryKey: qk.variants.detail(id ?? ''),
    enabled: Boolean(id),
    queryFn: async ({ signal }) => unwrap(await api.getVariant(id!, { signal })).variant,
    staleTime: 15_000,
    retry: (count, e) => !(e instanceof ApiError && e.status < 500) && count < 2,
  });
}

export function useFrameVersion(variantId: string | null, revision: number | null): FrameVersion {
  const pinned = typeof revision === 'number';
  const latestQ = useLatestVariant(variantId);
  const pinQ = useVariantAt(variantId, pinned ? revision : null);
  const latestVariant = latestQ.data;
  const latest = latestVariant?.revision ?? null;
  // a pin that equals the latest needs no second request to draw
  const variant = pinned
    ? (pinQ.data ??
      (latestVariant && latestVariant.revision === revision ? latestVariant : undefined))
    : latestVariant;
  const gone = isNotFound(latestQ.error) && !latestVariant;
  const pinMissing = pinned && isNotFound(pinQ.error) && !variant;
  const missing = Boolean(variantId) && !variant && (gone || pinMissing);
  const outdated = pinned && latest !== null && latest > revision;
  const loading = Boolean(variantId) && !variant && !missing && !(latestQ.isError || pinQ.isError);
  return {
    variant,
    latest,
    latestVariant,
    outdated,
    missing,
    gone,
    loading,
    failed: Boolean(variantId) && !variant && !missing && (latestQ.isError || pinQ.isError),
  };
}
