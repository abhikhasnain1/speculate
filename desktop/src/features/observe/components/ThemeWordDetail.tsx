import { useState } from 'react';
import type { ThemeSpec } from '../../../api/types';
import { Button, ErrorState, Skeleton } from '../../../ui';
import { plural } from '../lib/format';
import { useWordBooks, useWordPassages } from '../themeApi';

/** The books list shows this many from each end until the rest is asked for. */
const BOOKS_SHOWN = 3;

export interface ThemeWordDetailProps {
  dbId: string;
  word: string;
  theme: Partial<ThemeSpec>;
  /** '' is the whole library. */
  scope: string;
  /** Shows the word's passages in the results (the Must contain filter and the theme's search). */
  onShowPassages(word: string): void;
  /** Opens one passage on the map and in the passages panel. */
  onOpenPassage(chunkId: string): void;
  themeName: string;
}

/**
 * What a click on a word opens: where it is used (its most on-theme passages, each a click-through) and the same
 * word in each book it occurs in, by how on-theme its passages are against the rest of that book. Differences smaller
 * than the engine's noise figure are not drawn as differences.
 */
export function ThemeWordDetail(p: ThemeWordDetailProps) {
  const passages = useWordPassages(p.dbId, {
    theme: p.theme,
    word: p.word,
    limit: 5,
    ...(p.scope ? { source_id: p.scope } : {}),
  });
  const books = useWordBooks(p.dbId, { theme: p.theme, word: p.word });
  const [allBooks, setAllBooks] = useState(false);
  const list = books.data?.books ?? [];
  const noise = books.data?.noise ?? 0.03;
  const shownBooks =
    allBooks || list.length <= BOOKS_SHOWN * 2
      ? list
      : [...list.slice(0, BOOKS_SHOWN), ...list.slice(-BOOKS_SHOWN)];
  const top = Math.max(...list.map((b) => Math.abs(b.lift)), noise * 2);
  return (
    <div className="sp-obs-thw__detail" data-testid="theme-word-detail" data-word={p.word}>
      <h4 className="sp-obs-thw__h">Where it is used</h4>
      {passages.isError ? (
        <ErrorState message={passages.error.message} onRetry={() => void passages.refetch()} />
      ) : passages.isLoading ? (
        <div role="status" aria-label="Loading passages">
          <Skeleton height={12} />
          <Skeleton width="70%" height={12} />
        </div>
      ) : (
        <>
          <ul className="sp-obs-thw__snips" aria-label={`Passages that use ${p.word}`}>
            {(passages.data?.passages ?? []).map((s) => (
              <li key={s.chunk_id}>
                <button
                  type="button"
                  className="sp-obs-thw__snip"
                  data-testid="theme-word-passage"
                  onClick={() => p.onOpenPassage(s.chunk_id)}
                  title="Open this passage"
                >
                  <span className="sp-obs-thw__snip-book">{s.source_title}</span>
                  <span className="sp-obs-thw__snip-text">{s.text}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="sp-obs-thw__detail-foot">
            <span className="t-meta">
              {plural(passages.data?.total ?? 0, 'passage')} use it
              {p.scope ? ' in this book' : ''}. The most on-theme first.
            </span>
            <Button
              size="sm"
              variant="secondary"
              icon="search"
              onClick={() => p.onShowPassages(p.word)}
              data-testid="theme-word-show"
              title={`Search for ${p.themeName} with ${p.word} required, and show the passages`}
            >
              Show in results
            </Button>
          </div>
        </>
      )}
      <h4 className="sp-obs-thw__h">The same word in other books</h4>
      {books.isError ? (
        <ErrorState message={books.error.message} onRetry={() => void books.refetch()} />
      ) : books.isLoading ? (
        <Skeleton height={12} />
      ) : list.length === 0 ? (
        <p className="t-meta" data-testid="theme-word-books-empty">
          No book has {books.data?.min_passages ?? 3} or more passages with it
          {(books.data?.skipped_books ?? 0) > 0
            ? ` (${plural(books.data!.skipped_books, 'book')} use it less often).`
            : '.'}
        </p>
      ) : (
        <>
          <ul
            className="sp-obs-thw__books"
            data-testid="theme-word-books"
            aria-label="The word in each book"
          >
            {shownBooks.map((b) => {
              const clear = Math.abs(b.lift) >= noise;
              return (
                <li key={b.source_id} className="sp-obs-thw__book" data-clear={clear || undefined}>
                  <span className="sp-obs-thw__book-name" title={b.best.text}>
                    {b.source_title}
                  </span>
                  <span className="sp-obs-thw__book-n t-meta">{plural(b.passages, 'passage')}</span>
                  <span
                    className="sp-obs-thw__book-bar"
                    role="img"
                    aria-label={
                      clear
                        ? `${b.lift > 0 ? 'More' : 'Less'} on-theme than the rest of the book`
                        : 'About as on-theme as the rest of the book'
                    }
                  >
                    {clear ? (
                      <span
                        className="sp-obs-thw__book-fill"
                        data-sign={b.lift > 0 ? 'up' : 'down'}
                        style={{ width: `${Math.round((Math.abs(b.lift) / top) * 100)}%` }}
                      />
                    ) : (
                      <span className="sp-obs-thw__book-flat">no clear difference</span>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
          <div className="sp-obs-thw__detail-foot">
            <span className="t-meta">
              Against the rest of the same book. Differences under {noise.toFixed(2)} are noise; a
              book with fewer than 5 passages is a rough guide.
            </span>
            {list.length > BOOKS_SHOWN * 2 ? (
              <Button size="sm" variant="ghost" onClick={() => setAllBooks((v) => !v)}>
                {allBooks ? 'Fewer books' : `All ${list.length} books`}
              </Button>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
