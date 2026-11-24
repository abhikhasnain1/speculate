// Inspector line for a composition or context frame pinned to an older version of its poem. It only says so: the way
// to bring the newer version in is the Match Compose button of the toolbar.
import { relativeTime } from '../../library/format';
import type { CompositionFrame, ContextFrame } from '../model';
import { useFrameVersion } from '../render/version';

export function VersionNote({ frame }: { frame: CompositionFrame | ContextFrame }) {
  const ver = useFrameVersion(frame.variant_id, frame.revision);
  const pinned = frame.revision;
  if (!frame.variant_id || pinned === null) return null;
  const canUpdate = ver.latest !== null && ver.latest > pinned;
  if (!canUpdate && !ver.missing) return null;
  const when =
    ver.variant && ver.latestVariant && ver.variant.updated_at !== ver.latestVariant.updated_at
      ? relativeTime(ver.variant.updated_at)
      : '';
  const text = ver.missing
    ? ver.gone
      ? 'This composition was deleted.'
      : `Version ${pinned} is no longer available.`
    : `Showing version from ${when || `revision ${pinned}`}. Use Match Compose in the toolbar to update it.`;
  return (
    <div className="studio-version" data-testid="version-note">
      <p className="studio-hint">{text}</p>
    </div>
  );
}
