import { forwardRef, useMemo, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { useChunk } from '../../../api/queries';
import { Badge, IconButton, cx } from '../../../ui';
import type { QuerySpec } from '../../../api/types';
import {
  axisValueTitle,
  bridgeText,
  pageText,
  scoreLabel,
  termScoresText,
  type AxisEnds,
} from '../lib/format';
import { highlightWithRequired } from '../lib/query';

/** What a card shows. Results carry rank and score; a preview (a point that is not in the results) does not. */
export interface CardHit {
  chunk_id: string;
  source_title: string;
  text: string;
  page_start: number | null;
  page_end: number | null;
  rank?: number;
  score?: number;
  axis_value?: number;
  seq?: number;
  term_scores?: number[];
  bridge?: { regions: [number, number]; shares: [number, number] };
}

export interface PassageCardProps {
  hit: CardHit;
  words: readonly string[];
  /** Words the Must contain filter requires: they are marked exactly and more strongly. */
  required?: readonly string[];
  preview?: boolean;
  selected: boolean;
  excluded: boolean;
  readOnly: boolean;
  /** Why Exclude is unavailable when the list is read-only (a saved group). */
  readOnlyReason?: string;
  /** The two ends of an axis query: the card says where the passage sits between them. */
  axis?: AxisEnds | null;
  /** The query that produced the result: Both queries show each term's score. */
  spec?: QuerySpec | null;
  /** Names a region by id (Bridges cards say which two regions the passage sits between). */
  regionName?(id: number): string;
  /** Adds the passage to the examples for "Like these, not those". */
  onLike?(id: string, side: 'like' | 'unlike'): void;
  /** 0..1 position of the score within the result set; drives the rank bar. */
  scoreNorm: number;
  barColour: string;
  /** A bar colour on the left edge when the passage is also in another compare cell. */
  onSelect(id: string): void;
  onNavigate(direction: number, id: string): void;
  onLocate(id: string): void;
  onRelated(id: string): void;
  onToggleExclude(id: string): void;
  tabIndex?: number;
}

/** About this many characters of a neighbouring passage are shown: enough to read the lead-in, not a second card. */
export const CONTEXT_CHARS = 320;

/** The last `max` characters of `text`, starting at a word. */
export function tailText(text: string, max = CONTEXT_CHARS): string {
  const t = text.trim();
  if (t.length <= max) return t;
  const cut = t.slice(t.length - max);
  const sp = cut.indexOf(' ');
  return `… ${(sp > 0 && sp < 40 ? cut.slice(sp + 1) : cut).trim()}`;
}

/** The first `max` characters of `text`, ending at a word. */
export function headText(text: string, max = CONTEXT_CHARS): string {
  const t = text.trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max - 40 ? cut.slice(0, sp) : cut).trim()} …`;
}

/** One side of the context: a little of the neighbouring passage, or a note that the source starts or ends here. */
function ContextSide({
  id,
  side,
  loading,
}: {
  id: string | null | undefined;
  side: 'before' | 'after';
  loading: boolean;
}) {
  const chunk = useChunk(id ?? undefined);
  const testid = side === 'before' ? 'context-before' : 'context-after';
  const label = side === 'before' ? 'Before' : 'After';
  let body: string;
  if (!id)
    body = loading ? 'Loading…' : side === 'before' ? 'Start of the source.' : 'End of the source.';
  else if (chunk.data?.text)
    body = side === 'before' ? tailText(chunk.data.text) : headText(chunk.data.text);
  else body = chunk.isError ? 'This passage could not be loaded.' : 'Loading…';
  return (
    <div className="sp-obs-card__ctx" data-side={side} data-testid={testid}>
      <span className="sp-obs-card__ctxlabel">{label}</span>
      <p className="sp-obs-card__ctxtext" data-empty={!id || undefined}>
        {body}
      </p>
    </div>
  );
}

/** The passage before and the passage after, in reading order around the card's own text. */
function ContextAround({ id, children }: { id: string; children: ReactNode }) {
  const chunk = useChunk(id);
  const nb = chunk.data?.neighbours;
  const loading = !nb;
  return (
    <div className="sp-obs-card__around" data-testid="card-context">
      <ContextSide id={nb?.previous_id} side="before" loading={loading} />
      {children}
      <ContextSide id={nb?.next_id} side="after" loading={loading} />
    </div>
  );
}

const NO_WORDS: readonly string[] = [];

export const PassageCard = forwardRef<HTMLElement, PassageCardProps>(function PassageCard(
  {
    hit,
    words,
    required,
    preview,
    selected,
    excluded,
    readOnly,
    readOnlyReason,
    axis,
    spec,
    regionName,
    onLike,
    scoreNorm,
    barColour,
    onSelect,
    onNavigate,
    onLocate,
    onRelated,
    onToggleExclude,
    tabIndex = 0,
  },
  ref,
) {
  const [ctx, setCtx] = useState(false);
  const segments = useMemo(
    () => highlightWithRequired(hit.text, words, required ?? NO_WORDS),
    [hit.text, words, required],
  );
  const id = hit.chunk_id;
  const page = pageText(hit);
  const isAxis =
    !preview && Boolean(axis) && hit.axis_value !== undefined && hit.axis_value !== null;
  const score = scoreLabel({ score: hit.score ?? 0, axis_value: hit.axis_value }, axis);
  // An axis position is long ("95% toward calm"): it gets its own line instead of an ellipsis.
  const meta = preview
    ? `${hit.source_title} \u00b7 passage ${(hit.seq ?? 0) + 1}`
    : isAxis
      ? `#${hit.rank} \u00b7 ${hit.source_title}`
      : `#${hit.rank} \u00b7 ${hit.source_title} \u00b7 ${score}`;

  const terms = preview
    ? ''
    : termScoresText(hit, spec) || bridgeText(hit, spec, regionName ?? ((id) => `region ${id}`));

  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget) return;
    // Ctrl+C, Ctrl+L, Ctrl+X ... belong to the browser and the app, not to the card's single-key shortcuts.
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    switch (e.key) {
      case 'Enter':
      case ' ':
        onSelect(id);
        break;
      case 'ArrowDown':
        onNavigate(1, id);
        break;
      case 'ArrowUp':
        onNavigate(-1, id);
        break;
      case 'c':
      case 'C':
        setCtx((v) => !v);
        break;
      case 'l':
      case 'L':
        onLocate(id);
        break;
      case 'x':
      case 'X':
        if (!preview && !readOnly) onToggleExclude(id);
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  const passage = (
    <p
      className="sp-obs-card__text"
      data-testid="card-passage"
      data-marked={ctx ? 'true' : undefined}
    >
      {ctx ? <span className="sp-obs-card__ctxlabel">This passage</span> : null}
      {segments.map((s, i) =>
        s.hit ? (
          <strong
            key={i}
            className="sp-obs-match"
            data-required={s.required || undefined}
            data-testid={s.required ? 'required-word' : undefined}
          >
            {s.text}
          </strong>
        ) : (
          <span key={i}>{s.text}</span>
        ),
      )}
    </p>
  );
  return (
    <article
      ref={ref}
      className={cx(
        'sp-obs-card',
        selected && 'sp-obs-card--selected',
        excluded && 'sp-obs-card--excluded',
      )}
      data-testid={preview ? 'passage-preview' : 'passage-card'}
      data-chunk-id={id}
      data-rank={hit.rank}
      aria-current={selected ? 'true' : undefined}
      aria-label={`${meta}${isAxis ? ` \u00b7 ${score}` : ''}${excluded ? ', excluded' : ''}`}
      tabIndex={tabIndex}
      onClick={() => onSelect(id)}
      onKeyDown={onKey}
    >
      {preview ? null : (
        <span className="sp-obs-card__bar" aria-hidden="true" data-testid="rank-bar">
          <span
            className="sp-obs-card__barfill"
            style={{
              height: `${Math.round(Math.min(Math.max(scoreNorm, 0.06), 1) * 100)}%`,
              background: barColour,
            }}
          />
        </span>
      )}
      <div className="sp-obs-card__main">
        <div
          className="sp-obs-card__spot"
          data-testid="card-actions"
          role="group"
          aria-label="Passage actions"
          onClick={(e) => e.stopPropagation()}
        >
          <IconButton
            icon="align-justify"
            label={ctx ? 'Hide context' : 'Show context'}
            size="sm"
            aria-expanded={ctx}
            onClick={() => setCtx((v) => !v)}
          />
          <IconButton
            icon="focus"
            label="Locate on the map"
            size="sm"
            onClick={() => onLocate(id)}
          />
          <IconButton icon="link" label="Find related" size="sm" onClick={() => onRelated(id)} />
          {onLike ? (
            <>
              <IconButton icon="plus" label="Like" size="sm" onClick={() => onLike(id, 'like')} />
              <IconButton
                icon="minus"
                label="Not like"
                size="sm"
                onClick={() => onLike(id, 'unlike')}
              />
            </>
          ) : null}
          {!preview && (!readOnly || readOnlyReason) ? (
            <IconButton
              icon={excluded ? 'eye' : 'eye-off'}
              label={excluded ? 'Include' : 'Exclude'}
              size="sm"
              pressed={excluded}
              disabledReason={readOnly ? readOnlyReason : undefined}
              onClick={() => onToggleExclude(id)}
            />
          ) : null}
        </div>
        <div className="sp-obs-card__meta">
          <span className="sp-obs-card__title" title={meta}>
            {meta}
          </span>
          {preview ? <Badge tone="neutral">Not in results</Badge> : null}
          {page ? <span className="sp-obs-card__page">{page}</span> : null}
        </div>
        {isAxis ? (
          <span
            className="sp-obs-card__axis"
            data-testid="axis-position"
            title={hit.axis_value != null ? axisValueTitle(hit.axis_value) : undefined}
          >
            {score}
          </span>
        ) : null}
        {terms ? (
          <span className="sp-obs-card__terms" data-testid="term-scores">
            {terms}
          </span>
        ) : null}
        {ctx ? <ContextAround id={id}>{passage}</ContextAround> : passage}
      </div>
    </article>
  );
});
