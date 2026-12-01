import { useState } from 'react';
import type { KeywordsOut } from '../../../api/types';
import { Button, Icon, Skeleton } from '../../../ui';
import { plural } from '../lib/format';

/** Words shown before "More words". */
const FIRST = 14;

export interface DistinctiveWordsProps {
  /** What the words describe, in words: "the region harbour · lantern". */
  label: string;
  data: KeywordsOut | undefined;
  loading: boolean;
  error?: string;
  onRetry?(): void;
  /** The words picked so far (they filter the passages). */
  picked: readonly string[];
  /** Absent: the words are shown only, not picked (the results of a search: see `ObserveWorkspace`). */
  onPick?(word: string): void;
  /** Saves the passages that carry the picked words (the results on screen) as a group. */
  onSave(): void;
  saveDisabledReason?: string;
}

/**
 * The Distinctive words section of the passages panel: the words the selection uses more than the rest of the
 * database. A word is a button: it filters the same selection to the passages that carry it (for search results the words
 * are shown only: picking one would run the search again over other passages). Not to be confused with
 * the Distinctive passages search (More menu), which finds passages that set sources apart.
 */
export function DistinctiveWords(p: DistinctiveWordsProps) {
  const [open, setOpen] = useState(true);
  const [all, setAll] = useState(false);
  const words = p.data?.words ?? [];
  const shown = all ? words : words.slice(0, FIRST);
  const size = p.data?.selection.passages ?? 0;
  return (
    <section
      className="sp-obs-kw"
      aria-label="Distinctive words"
      data-testid="distinctive-words"
      data-open={open || undefined}
    >
      <button
        type="button"
        className="sp-obs-sec__toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        title="Words this selection uses more than the rest of the database. Not the same as the search for distinctive passages, which finds passages that set sources apart."
      >
        <Icon name={open ? 'chevron-down' : 'chevron-right'} size={16} />
        <span className="sp-obs-sec__title">Distinctive words</span>
        <span className="sp-obs-sec__note t-meta">in {p.label}</span>
      </button>
      {open ? (
        <div className="sp-obs-sec__body">
          {p.error ? (
            <p className="sp-obs-notice sp-obs-notice--error" role="alert" data-testid="kw-error">
              {p.error}{' '}
              {p.onRetry ? (
                <Button size="sm" variant="secondary" onClick={p.onRetry}>
                  Try again
                </Button>
              ) : null}
            </p>
          ) : p.loading && !p.data ? (
            <div role="status" aria-label="Loading words" data-testid="kw-loading">
              <Skeleton height={12} />
              <Skeleton width="70%" height={12} />
            </div>
          ) : words.length === 0 ? (
            <p className="t-meta" data-testid="kw-empty">
              {size === 0
                ? 'No passages are selected.'
                : 'No word stands out: this selection reads like the rest of the database.'}
            </p>
          ) : (
            <>
              <ul className="sp-obs-kw__list" data-testid="kw-list" aria-label="Distinctive words">
                {shown.map((w) => {
                  const on = p.picked.includes(w.word);
                  const counts = `${w.word}: ${plural(w.count, 'use')} here in ${plural(w.passages, 'passage')}, ${w.rest_count.toLocaleString()} elsewhere.`;
                  if (!p.onPick)
                    return (
                      <li key={w.word}>
                        <span
                          className="sp-obs-kw__word"
                          data-static=""
                          data-testid="kw-word"
                          data-word={w.word}
                          title={counts}
                        >
                          {w.word}
                          <span className="sp-obs-kw__count">{w.count}</span>
                        </span>
                      </li>
                    );
                  const pick = p.onPick;
                  return (
                    <li key={w.word}>
                      <button
                        type="button"
                        className="sp-obs-kw__word"
                        aria-pressed={on}
                        data-testid="kw-word"
                        data-word={w.word}
                        title={`${counts} ${on ? 'Click to stop requiring it.' : 'Click to show only passages with this word.'}`}
                        onClick={() => pick(w.word)}
                      >
                        {w.word}
                        <span className="sp-obs-kw__count">{w.count}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <div className="sp-obs-kw__foot">
                {words.length > FIRST ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setAll((v) => !v)}
                    data-testid="kw-more"
                  >
                    {all ? 'Fewer words' : `More words (${words.length - FIRST})`}
                  </Button>
                ) : null}
                {p.onPick ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="save"
                    disabledReason={
                      p.picked.length === 0 ? 'Pick one or more words first' : p.saveDisabledReason
                    }
                    onClick={p.onSave}
                    data-testid="kw-save"
                    title="Save the passages that carry the picked words as a paragraph group"
                  >
                    Save as group
                  </Button>
                ) : null}
              </div>
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}
