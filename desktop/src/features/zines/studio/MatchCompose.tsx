// "Match Compose": one quiet icon button in the toolbar of a frame that shows a composition. It makes the frame show the
// composition exactly as Compose does now: the latest version, with Compose's effects and text settings.
import { useDoc } from '../store';
import type { CompContextFrame, CompositionFrame, ContextFrame } from '../model';
import { findComposition } from '../contextLinks';
import { hasOwnLook } from '../matchCompose';
import { useFrameVersion } from '../render/version';
import { act } from './actions';
import { TBtn } from './ui';

export const MATCH_TIP =
  "Show this exactly as it is in Compose now: the latest version, with Compose's effects and text settings";

export function MatchCompose({ f }: { f: CompositionFrame | ContextFrame | CompContextFrame }) {
  const comp = useDoc((s) =>
    f.type === 'comp_context' ? findComposition(s.pages, f.composition_id)?.frame : undefined,
  );
  const source = f.type === 'comp_context' ? comp : f;
  const ver = useFrameVersion(source?.variant_id ?? null, source?.revision ?? null);
  if (!source?.variant_id) return null;
  const outdated = source.revision !== null && ver.latest !== null && ver.latest > source.revision;
  const matched = !outdated && !hasOwnLook(f);
  return (
    <TBtn
      label="Match Compose"
      tip={matched ? 'Matches Compose' : MATCH_TIP}
      local="match-compose"
      disabledReason={matched ? 'Matches Compose' : undefined}
      onClick={() => {
        if (matched || ver.latest === null) return;
        act.matchCompose(f.id, new Map([[source.variant_id!, ver.latest]]));
      }}
      data-testid="match-compose"
      data-matched={matched ? 'true' : 'false'}
    />
  );
}
