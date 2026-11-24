import { parseBlocks, parseFrontMatter, plainText } from './markdown';
import type { Block, FrontMatter } from './markdown';
import { shortcutsMarkdown } from './shortcutsArticle';

export interface Article {
  slug: string;
  meta: FrontMatter;
  blocks: Block[];
  /** Lower-cased title and body text, for search. */
  haystack: string;
}

// Every article is a Markdown file in ./articles, bundled with the app (nothing is fetched).
const files = import.meta.glob<string>('./articles/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
});

function blockText(b: Block): string {
  switch (b.t) {
    case 'h':
    case 'p':
    case 'note':
      return plainText(b.c);
    case 'fig':
      return b.alt;
    case 'ul':
    case 'ol':
      return b.items.map(plainText).join(' ');
    case 'table':
      return [b.head, ...b.rows].map((r) => r.map(plainText).join(' ')).join(' ');
    case 'code':
      return b.v;
  }
}

export function buildArticle(slug: string, raw: string): Article {
  const { meta, body } = parseFrontMatter(raw);
  const text = meta.generated === 'shortcuts' ? `${body}\n\n${shortcutsMarkdown()}` : body;
  const blocks = parseBlocks(text);
  return {
    slug,
    meta,
    blocks,
    haystack: `${meta.title} ${meta.summary} ${blocks.map(blockText).join(' ')}`.toLowerCase(),
  };
}

export const ARTICLES: readonly Article[] = Object.entries(files)
  .map(([path, raw]) => buildArticle(/([^/]+)\.md$/.exec(path)![1]!, raw))
  .sort((a, b) => a.meta.order - b.meta.order || a.meta.title.localeCompare(b.meta.title));

export const FIRST_ARTICLE: Article = ARTICLES[0]!;

export function findArticle(slug: string | undefined): Article | undefined {
  return slug ? ARTICLES.find((a) => a.slug === slug) : undefined;
}

/** Articles grouped by section, in reading order. */
export function sections(
  list: readonly Article[] = ARTICLES,
): { name: string; items: Article[] }[] {
  const out: { name: string; items: Article[] }[] = [];
  for (const a of list) {
    let s = out.find((x) => x.name === a.meta.section);
    if (!s) out.push((s = { name: a.meta.section, items: [] }));
    s.items.push(a);
  }
  return out;
}

/** Articles whose title or text contain every word of the query. An empty query keeps them all. */
export function searchArticles(query: string, list: readonly Article[] = ARTICLES): Article[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...list];
  return list.filter((a) => words.every((w) => a.haystack.includes(w)));
}

export function neighbours(slug: string): { prev?: Article; next?: Article } {
  const i = ARTICLES.findIndex((a) => a.slug === slug);
  return { prev: i > 0 ? ARTICLES[i - 1] : undefined, next: ARTICLES[i + 1] };
}

export const wikiPath = (slug: string, at?: string) => `/wiki/${slug}${at ? `?at=${at}` : ''}`;
