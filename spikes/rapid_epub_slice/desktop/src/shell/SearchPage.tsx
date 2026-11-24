import { useEffect, useRef, useState } from 'react';
import { EmptyState, ErrorState, Icon, PageHeader, SkeletonList, Badge } from '../ui';
import type { IconName } from '../ui';
import { navigate, replaceRoute, useRoute } from '../app/router';
import { errorMessage } from './errors';
import { KIND_LABEL, routeFor, useRecordRecent, useSearch } from './api';

const KIND_ICON: Record<string, IconName> = {
  source: 'sources',
  collection: 'collections',
  db: 'databases',
  group: 'layers',
  text: 'texts',
  variant: 'texts',
  zine: 'zines',
  project: 'projects',
};

function Snippet({ text, start, end }: { text: string; start: number; end: number }) {
  return (
    <span className="sp-search-page__snippet">
      {text.slice(0, start)}
      <mark>{text.slice(start, end)}</mark>
      {text.slice(end)}
    </span>
  );
}

/** The "See all results" page (`#/search?q=`), rendered by the shell. */
export function SearchPage() {
  const route = useRoute();
  const urlQ = route.query.get('q') ?? '';
  const [q, setQ] = useState(urlQ);
  // What the address holds, so a new `?q=` (the palette's "See all results" while this page is open) replaces the box,
  // and typing is written back to the address without a history entry per keystroke.
  const written = useRef(urlQ);
  useEffect(() => {
    if (urlQ !== written.current) {
      written.current = urlQ;
      setQ(urlQ);
    }
  }, [urlQ]);
  useEffect(() => {
    if (q === written.current) return undefined;
    const t = window.setTimeout(() => {
      written.current = q;
      replaceRoute(q.trim() ? `/search?q=${encodeURIComponent(q)}` : '/search');
    }, 250);
    return () => window.clearTimeout(t);
  }, [q]);
  const [kind, setKind] = useState<string | null>(null);
  const search = useSearch(q, { limit: 100 });
  const record = useRecordRecent();
  const all = search.data?.results ?? [];
  const kinds = [...new Set(all.map((r) => r.kind))];
  const shown = kind ? all.filter((r) => r.kind === kind) : all;
  const passages = search.data?.passages ?? [];
  return (
    <div className="sp-screen" data-testid="screen-search">
      <PageHeader
        spec={{
          title: 'Search',
          subtitle: q.trim()
            ? `Results for “${q.trim()}”`
            : 'Search titles, authors, tags, texts and passages',
          search: { value: q, onChange: setQ, placeholder: 'Search your library' },
          filters: kinds.map((k) => ({
            id: k,
            label: KIND_LABEL[k] ?? k,
            active: kind === k,
            count: all.filter((r) => r.kind === k).length,
            onToggle: () => setKind(kind === k ? null : k),
          })),
        }}
      />
      <div className="sp-screen__body sp-search-page">
        {search.isPending && !search.isError && q.trim() ? <SkeletonList rows={6} /> : null}
        {!q.trim() ? (
          <EmptyState
            compact
            title="Type to search"
            description="Search covers every kind of item."
            illustration="search"
          />
        ) : null}
        {q.trim() && search.isError ? (
          <ErrorState
            title="The search failed"
            message={errorMessage(search.error, 'The engine did not answer.')}
            retrying={search.isFetching}
            onRetry={() => void search.refetch()}
          />
        ) : null}
        {q.trim() &&
        !search.isPending &&
        !search.isError &&
        shown.length === 0 &&
        passages.length === 0 ? (
          <EmptyState
            title="Nothing found"
            description="Try a different spelling or fewer words."
            illustration="search"
          />
        ) : null}
        <ul className="sp-search-page__list" aria-label="Results">
          {shown.map((r) => (
            <li key={`${r.kind}:${r.id}`}>
              <button
                type="button"
                className="sp-search-page__row"
                onClick={() => {
                  navigate(routeFor(r.kind, r.id, r.parent));
                  record.mutate({ kind: r.kind, id: r.id });
                }}
              >
                <Icon name={KIND_ICON[r.kind] ?? 'file'} size={20} />
                <span className="sp-search-page__main">
                  <span className="sp-search-page__title">{r.title}</span>
                  {r.subtitle ? <span className="t-meta">{r.subtitle}</span> : null}
                  {r.snippet ? (
                    <Snippet
                      text={r.snippet.text}
                      start={r.snippet.match_start}
                      end={r.snippet.match_end}
                    />
                  ) : null}
                </span>
                <Badge>{(KIND_LABEL[r.kind] ?? r.kind).replace(/s$/, '')}</Badge>
              </button>
            </li>
          ))}
        </ul>
        {passages.length > 0 ? (
          <section aria-label="Passages">
            <h2 className="t-label sp-search-page__h">Passages</h2>
            <ul className="sp-search-page__list">
              {passages.map((p) => (
                <li key={p.chunk_id}>
                  <button
                    type="button"
                    className="sp-search-page__row"
                    onClick={() => navigate(`/observe/${encodeURIComponent(p.db_id)}`)}
                  >
                    <Icon name="observe" size={20} />
                    <span className="sp-search-page__main">
                      <span className="sp-search-page__title">{p.source_title}</span>
                      <span className="sp-search-page__snippet">{p.text}</span>
                      <span className="t-meta">{p.db_title}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}
