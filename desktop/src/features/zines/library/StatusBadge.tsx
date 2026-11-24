import { Badge } from '../../../ui';
import { relativeTime } from '../../library/format';
import { useZineExports } from '../api';
import type { ZineV2 } from '../model';

export function StatusBadge({ zine }: { zine: ZineV2 }) {
  const exports = useZineExports(zine.export_count > 0 ? zine.id : undefined);
  if (zine.export_count === 0) return <Badge tone="neutral">Draft</Badge>;
  const last = exports.data?.[0]?.created_at;
  return <Badge tone="success">{last ? `Exported ${relativeTime(last)}` : 'Exported'}</Badge>;
}
