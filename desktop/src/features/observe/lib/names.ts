import type { Database, Group, QuerySpec } from '../../../api/types';
import { firstWords, plural } from './format';
import { display } from './query';

export const NAME_WORDS = 5;
const NAME_MAX_CHARS = 48;

/** The query as plain words, without the quotes `display` puts around free text. */
export function queryWordsText(
  spec: QuerySpec,
  titles: Readonly<Record<string, string>> = {},
): string {
  return display(spec, titles).replace(/^"|"$/g, '').replace(/\s+/g, ' ').trim();
}

/** The first few words of a query, with an ellipsis when it is longer. Never longer than a short title. */
export function shortQuery(text: string, words = NAME_WORDS): string {
  const clean = text.replace(/^"|"$/g, '').replace(/\s+/g, ' ').trim();
  const short = firstWords(clean, words);
  return short.length > NAME_MAX_CHARS ? `${short.slice(0, NAME_MAX_CHARS - 1).trimEnd()}…` : short;
}

export interface RelatedSource {
  title: string;
  rank: number;
}

/**
 * The name a new group starts with. After "Find related" it is "Related to <source title> #<rank>"; otherwise it is the
 * first few words of the query. The creator can still rename it in the dialog.
 */
export function defaultGroupName(
  spec: QuerySpec,
  related?: RelatedSource | null,
  titles: Readonly<Record<string, string>> = {},
): string {
  if (related && related.title.trim() !== '')
    return `Related to ${shortQuery(related.title, 6)} #${related.rank}`;
  return shortQuery(queryWordsText(spec, titles)) || 'Untitled group';
}

/** Second line of a saved-group option: "database · query (shortened) · N passages". */
export function groupMeta(group: Group, databases: readonly Database[]): string {
  const db = databases.find((d) => d.id === group.db_id)?.title ?? 'Unknown database';
  return `${db} · ${shortQuery(group.query_text, 8)} · ${plural(group.member_count, 'passage')}`;
}
