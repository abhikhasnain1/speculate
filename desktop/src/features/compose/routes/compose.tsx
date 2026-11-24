import { ComposeScreen } from '../ComposeScreen';
import { NewCompose } from '../ui/NewCompose';

/**
 * Route `compose`: /compose/:textId with `?variant=` and `?group=` (alias `group_id`).
 * /compose/new?group_id=… shows a text picker with the group preselected. The key remounts the session per text.
 */
export default function ComposeRoute({ params }: { params: Record<string, string> }) {
  const textId = params.textId ?? '';
  if (textId === 'new') return <NewCompose />;
  return <ComposeScreen key={textId} textId={textId} />;
}
