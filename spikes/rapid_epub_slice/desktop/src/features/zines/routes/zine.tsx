import { StudioScreen } from '../studio/StudioScreen';

/** Route `zine`: /zines/:id, the freeform studio. The key remounts the studio per zine. */
export default function ZineRoute({ params }: { params: Record<string, string> }) {
  const id = params.id ?? '';
  return <StudioScreen key={id} id={id} />;
}
