import { WikiScreen } from '../WikiScreen';

export default function WikiArticleRoute({ params }: { params: Record<string, string> }) {
  return <WikiScreen slug={params.slug} />;
}
