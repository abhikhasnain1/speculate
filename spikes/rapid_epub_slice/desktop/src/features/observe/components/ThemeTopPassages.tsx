import { useMemo, useState } from 'react';
import type { ThemeSpec, ThemeTopPassage } from '../../../api/types';
import { Button, ErrorState } from '../../../ui';
import { clearWords, dropText } from '../lib/themeWords';
import { useLeaveOneOut } from '../themeApi';

export interface ThemeTopPassagesProps {
  dbId: string;
  theme: Partial<ThemeSpec>;
  themeName: string;
  passages: readonly ThemeTopPassage[];
  onOpenPassage(chunkId: string): void;
}

/**
 * The theme's top passages, each with an on-demand "which words?": the engine takes each word out in turn, reads the
 * passage again, and reports how far it falls toward the theme. Only words clearly above the noise floor are pointed out.
 */
export function ThemeTopPassages(p: ThemeTopPassagesProps) {
  const [open, setOpen] = useState<string | null>(null);
  if (p.passages.length === 0) return null;
  return (
    <section
      className="sp-obs-thw__top"
      aria-label="The theme's top passages"
      data-testid="theme-top-passages"
    >
      <h3 className="sp-obs-thw__h3">Top passages</h3>
      <p className="t-meta">
        The button on a passage shows which words make it read as {p.themeName}. It re-reads the
        passage once per word, so it runs only when asked.
      </p>
      <ul className="sp-obs-thw__tops">
        {p.passages.map((t) => (
          <li key={t.chunk_id} className="sp-obs-thw__topcard" data-testid="theme-top-passage">
            <div className="sp-obs-thw__topmeta">
              <span className="sp-obs-thw__snip-book">
                #{t.rank} {'·'} {t.source_title}
              </span>
              <Button
                size="sm"
                variant={open === t.chunk_id ? 'primary' : 'secondary'}
                aria-expanded={open === t.chunk_id}
                data-testid="loo-open"
                onClick={() => setOpen((cur) => (cur === t.chunk_id ? null : t.chunk_id))}
              >
                Which words?
              </Button>
            </div>
            {open === t.chunk_id ? (
              <LeaveOneOut
                dbId={p.dbId}
                theme={p.theme}
                themeName={p.themeName}
                chunkId={t.chunk_id}
                onOpenPassage={p.onOpenPassage}
                onClose={() => setOpen(null)}
              />
            ) : (
              <button
                type="button"
                className="sp-obs-thw__toptext"
                onClick={() => p.onOpenPassage(t.chunk_id)}
                title="Open this passage"
              >
                {t.text}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function LeaveOneOut({
  dbId,
  theme,
  themeName,
  chunkId,
  onOpenPassage,
  onClose,
}: {
  dbId: string;
  theme: Partial<ThemeSpec>;
  themeName: string;
  chunkId: string;
  onOpenPassage(id: string): void;
  onClose(): void;
}) {
  const q = useLeaveOneOut(dbId, { theme, chunk_id: chunkId });
  const data = q.data;
  const clear = useMemo(() => (data ? clearWords(data.words, 5) : []), [data]);
  const marked = useMemo(() => {
    if (!data) return [];
    // The clear words' places in the text, in order, so the passage can be shown with them marked.
    const spans = clear
      .flatMap((w) => w.spans.map(([a, b]) => ({ a, b })))
      .sort((x, y) => x.a - y.a);
    const out: { text: string; on: boolean }[] = [];
    let at = 0;
    for (const s of spans) {
      if (s.a < at) continue;
      if (s.a > at) out.push({ text: data.text.slice(at, s.a), on: false });
      out.push({ text: data.text.slice(s.a, s.b), on: true });
      at = s.b;
    }
    if (at < data.text.length) out.push({ text: data.text.slice(at), on: false });
    return out;
  }, [data, clear]);
  if (q.isError)
    return (
      <div data-testid="loo-error">
        <ErrorState message={q.error.message} onRetry={() => void q.refetch()} />
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
    );
  if (!data)
    return (
      <p className="t-meta" role="status" aria-busy="true" data-testid="loo-busy">
        Reading the passage again, one word at a time{'…'}
      </p>
    );
  return (
    <div className="sp-obs-thw__loo" data-testid="loo-result">
      <p className="sp-obs-thw__looText" data-testid="loo-text">
        {marked.map((m, i) =>
          m.on ? (
            <mark key={i} className="sp-obs-thw__mark">
              {m.text}
            </mark>
          ) : (
            <span key={i}>{m.text}</span>
          ),
        )}
      </p>
      {clear.length > 0 ? (
        <ul
          className="sp-obs-thw__looList"
          aria-label={`Words that make this read as ${themeName}`}
        >
          {clear.map((w) => (
            <li key={w.word} data-testid="loo-word" data-word={w.word}>
              <span>{w.word}</span>
              <span
                className="t-meta"
                title="How far the passage's closeness to the theme falls without this word"
              >
                {dropText(w.drop)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="t-meta" data-testid="loo-none">
          No single word clearly holds this passage to {themeName}: its closeness comes from the
          whole.
        </p>
      )}
      <p className="t-meta">
        Higher than {data.percentile >= 99.5 ? 'nearly all' : `${Math.round(data.percentile)} %`} of
        the library{'’'}s passages. Differences smaller than the noise (what removing a word like{' '}
        {'“the”'} does) are not shown, and names are left out.
      </p>
      <div className="sp-obs-thw__loo-foot">
        <Button size="sm" variant="ghost" onClick={() => onOpenPassage(chunkId)}>
          Open passage
        </Button>
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
    </div>
  );
}
