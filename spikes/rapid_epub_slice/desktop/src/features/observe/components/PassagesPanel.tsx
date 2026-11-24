import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { navigate as goTo } from '../../../app/router';
import { Badge, Button, EmptyState, ErrorState, IconButton, Skeleton, Switch } from '../../../ui';
import { OllamaDown } from '../../embed/OllamaDown';
import { plotValue, plural } from '../lib/format';
import { queryWords } from '../lib/query';
import { hitsRankedTowardNegative } from '../lib/chart2d';
import { rampColour } from '../lib/palette';
import type { QuerySpec, Hit } from '../../../api/types';
import { PassageCard, type CardHit } from './PassageCard';

const MAX_CARDS = 200;

const MIN_N = 1;
const MAX_N = 100;
const READ_ONLY_REASON = 'This saved group is read-only. Use “Re-run as new query” to change it.';

/** A single result-count stepper (1 to 100): minus, a number you can type, plus. */
export function CountStepper({
  value,
  onChange,
  disabled,
  disabledReason,
  onNote,
}: {
  value: number;
  onChange(n: number): void;
  disabled?: boolean;
  /** Why the stepper is unavailable (shown on the buttons and the field). */
  disabledReason?: string;
  /** Told when a typed number had to be changed, or cleared again when it was accepted as typed. */
  onNote?(message: string): void;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const clamp = (n: number) => Math.min(Math.max(Math.round(n), MIN_N), MAX_N);
  const step = (dir: number) => {
    if (dir > 0) {
      const s = value < 10 ? 1 : value < 50 ? 5 : 10;
      onChange(clamp(Math.floor(value / s) * s + s));
      onNote?.('');
    } else {
      const s = value <= 10 ? 1 : value <= 50 ? 5 : 10;
      onChange(clamp(Math.ceil(value / s) * s - s));
      onNote?.('');
    }
  };
  const commit = () => {
    const n = parseInt(text, 10);
    if (Number.isFinite(n)) {
      const c = clamp(n);
      onChange(c);
      setText(String(c));
      onNote?.(c === n ? '' : `Passages are limited to ${MIN_N}–${MAX_N}, so this shows ${c}.`);
    } else {
      setText(String(value));
      onNote?.(`Enter a number from ${MIN_N} to ${MAX_N}. Still showing ${value}.`);
    }
  };
  return (
    <div className="sp-obs-stepper" role="group" aria-label="Number of passages">
      <IconButton
        icon="minus"
        label="Fewer passages"
        size="md"
        disabledReason={disabled ? disabledReason : undefined}
        disabled={disabled || value <= 1}
        onClick={() => step(-1)}
      />
      <input
        className="sp-obs-stepper__input"
        type="number"
        inputMode="numeric"
        min={1}
        max={100}
        value={text}
        disabled={disabled}
        title={disabled ? disabledReason : undefined}
        aria-label="Passages to retrieve"
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
      />
      <IconButton
        icon="plus"
        label="More passages"
        size="md"
        disabledReason={disabled ? disabledReason : undefined}
        disabled={disabled || value >= 100}
        onClick={() => step(1)}
      />
    </div>
  );
}

export interface PassagesPanelProps {
  hits: readonly Hit[];
  spec: QuerySpec | null;
  queryText: string;
  model: string;
  groupName?: string;
  topN: number;
  perSource: boolean;
  /** Spread out: near-duplicates are pushed down so the results cover more ground. */
  diversify: boolean;
  onDiversify(on: boolean): void;
  /** Adds a passage to the Like or Not like list of "Like these, not those". */
  onLike(id: string, side: 'like' | 'unlike'): void;
  readOnly: boolean;
  busy: boolean;
  notice: string;
  /** The query failed: the message, and the engine's error code when it gave one. */
  error?: { message: string; code?: string };
  onRetry?(): void;
  /** The two ends of an axis query, so a card can say where a passage sits between them. */
  axis?: { negative: string; positive: string } | null;
  selectedId: string;
  excluded: ReadonlySet<string>;
  preview: CardHit | null;
  onTopN(n: number): void;
  onPerSource(on: boolean): void;
  onSelect(id: string): void;
  onLocate(id: string): void;
  onRelated(id: string): void;
  onToggleExclude(id: string): void;
  /** Opens the save dialog (the icon at the top of the panel). */
  onSave?(): void;
  /** Why saving is unavailable right now (nothing to save, or the results are still loading). */
  saveDisabledReason?: string;
  /** Whether a query has been run (distinguishes "nothing yet" from "nothing matched"). */
  ran: boolean;
  /** Words the Must contain filter requires: marked in every card. */
  requiredWords?: readonly string[];
  /** What narrows the query (the filters and Must contain), in words, for the empty state. */
  filterNote?: string;
  /** Shown instead of the empty message before any query (database details, recent queries). */
  intro?: ReactNode;
  /** Sections between the controls and the cards (Distinctive words, what the filters leave out). */
  sections?: ReactNode;
  /** Names a region by id, for Bridges cards. */
  regionName?(id: number): string;
  /** The switch between this panel and the Theme words panel, drawn above the panel's head. */
  switcher?: ReactNode;
}

/** Errors where the cure is in Settings: the embedding server is down or the model is not installed. */
function needsModelSetup(error: { message: string; code?: string }): boolean {
  return (
    error.code === 'ollama_unavailable' ||
    error.code === 'model_not_configured' ||
    error.code === 'model_unavailable' ||
    /ollama|embedding (server|model)|model .*(not|missing)/i.test(error.message)
  );
}

function SkeletonCards() {
  return (
    <ul
      className="sp-obs-skel"
      role="status"
      aria-label="Loading results"
      data-testid="results-skeleton"
    >
      {[0, 1, 2, 3].map((i) => (
        <li key={i} className="sp-obs-skel__card" aria-hidden="true">
          <Skeleton width="55%" height={12} />
          <Skeleton height={12} />
          <Skeleton height={12} />
          <Skeleton width="70%" height={12} />
        </li>
      ))}
    </ul>
  );
}

export function PassagesPanel(p: PassagesPanelProps) {
  const [countNote, setCountNote] = useState('');
  const words = useMemo(() => queryWords(p.spec), [p.spec]);
  const refs = useRef(new Map<string, HTMLElement>());
  const shown = p.hits.slice(0, MAX_CARDS);
  const { lo, hi } = useMemo(() => {
    const vs = shown.map(plotValue);
    return { lo: Math.min(...vs), hi: Math.max(...vs) };
  }, [shown]);
  // For an axis query ranked toward the negative pole the best result has the lowest position: it gets the tallest bar.
  const flip = p.spec?.kind === 'axis' && hitsRankedTowardNegative(shown);
  const norm = (h: Hit) => {
    if (hi - lo < 1e-9) return 1;
    const n = (plotValue(h) - lo) / (hi - lo);
    return flip ? 1 - n : n;
  };

  // Keep the selected card in view when the selection came from the map.
  useEffect(() => {
    if (!p.selectedId) return;
    refs.current.get(p.selectedId)?.scrollIntoView?.({ block: 'nearest' });
  }, [p.selectedId]);

  const navigate = (dir: number, id: string) => {
    const i = shown.findIndex((h) => h.chunk_id === id);
    const next = shown[Math.min(Math.max(i + dir, 0), shown.length - 1)];
    if (!next || next.chunk_id === id) return;
    p.onSelect(next.chunk_id);
    refs.current.get(next.chunk_id)?.focus();
  };
  const tabbable = shown.some((h) => h.chunk_id === p.selectedId)
    ? p.selectedId
    : shown[0]?.chunk_id;

  return (
    <section className="sp-obs-panel" aria-label="Retrieved passages" data-testid="passages-panel">
      {p.switcher ? <div className="sp-obs-panel__switch">{p.switcher}</div> : null}
      <div className="sp-obs-panel__head" data-testid="panel-head">
        <div className="sp-obs-pills" data-testid="pills">
          <Badge tone="accent" title={p.queryText}>
            Query: {p.queryText || '\u2014'}
          </Badge>
          <Badge tone="neutral">Model: {p.model || '\u2014'}</Badge>
          {p.groupName ? <Badge tone="info">Group: {p.groupName}</Badge> : null}
        </div>
        {p.onSave ? (
          <IconButton
            icon="save"
            label="Save as paragraph group"
            size="md"
            className="sp-obs-panel__save"
            disabledReason={p.saveDisabledReason}
            onClick={p.onSave}
          />
        ) : null}
      </div>
      <div className="sp-obs-controls">
        <span className="sp-obs-controls__label" id="sp-obs-show">
          Show
        </span>
        <CountStepper
          value={p.topN}
          onChange={p.onTopN}
          disabled={p.readOnly}
          disabledReason={READ_ONLY_REASON}
          onNote={setCountNote}
        />
        <span className="sp-obs-controls__label">passages</span>
        <span title={p.readOnly ? READ_ONLY_REASON : undefined}>
          <Switch
            label="Per source"
            checked={p.perSource}
            disabled={p.readOnly}
            onCheckedChange={p.onPerSource}
          />
        </span>
        <span
          title={
            p.readOnly
              ? READ_ONLY_REASON
              : 'Push near-duplicates down so the results cover more ground'
          }
        >
          <Switch
            label="Spread out"
            checked={p.diversify}
            disabled={p.readOnly}
            onCheckedChange={p.onDiversify}
          />
        </span>
        <span className="sp-obs-controls__count" data-testid="result-count">
          {p.hits.length > 0 ? plural(p.hits.length, 'passage') : ''}
        </span>
      </div>
      {countNote ? (
        <p className="sp-obs-notice" role="status" data-testid="count-note">
          {countNote}
        </p>
      ) : null}
      {!p.readOnly && p.excluded.size > 0 ? (
        <p className="sp-obs-leftout" role="status" data-testid="left-out">
          {p.excluded.size} left out {'—'} applies when you save
        </p>
      ) : null}
      {p.notice ? (
        <p className="sp-obs-notice" role="status">
          {p.notice}
        </p>
      ) : null}
      {p.error && p.error.code === 'ollama_unavailable' ? (
        <div className="sp-obs-errorblock" data-testid="query-error">
          <OllamaDown onUp={p.onRetry} />
        </div>
      ) : p.error ? (
        <div className="sp-obs-errorblock" data-testid="query-error">
          <ErrorState
            title="The search did not run"
            message={p.error.message}
            onRetry={p.onRetry}
          />
          {needsModelSetup(p.error) ? (
            <p className="sp-obs-errorblock__hint" data-testid="error-hint">
              Check that Ollama is running and the model is installed: Settings, Models.{' '}
              <Button
                size="sm"
                variant="secondary"
                onClick={() => goTo('/settings?section=models')}
              >
                Open Settings
              </Button>
            </p>
          ) : null}
        </div>
      ) : null}
      <div className="sp-obs-list" aria-busy={p.busy} data-busy={p.busy || undefined}>
        {p.busy ? <div className="sp-obs-busybar" aria-hidden="true" /> : null}
        {p.sections ? (
          <div className="sp-obs-sections" data-testid="panel-sections">
            {p.sections}
          </div>
        ) : null}
        {p.preview ? (
          <PassageCard
            hit={p.preview}
            words={words}
            preview
            selected
            excluded={false}
            readOnly
            axis={p.axis}
            spec={p.spec}
            onLike={p.onLike}
            scoreNorm={0}
            barColour="transparent"
            onSelect={p.onSelect}
            onNavigate={() => undefined}
            onLocate={p.onLocate}
            onRelated={p.onRelated}
            onToggleExclude={() => undefined}
          />
        ) : null}
        {shown.length === 0 && p.error ? null : shown.length === 0 && p.busy && !p.intro ? (
          <SkeletonCards />
        ) : shown.length === 0 && p.intro ? (
          p.intro
        ) : shown.length === 0 && p.busy ? (
          <SkeletonCards />
        ) : shown.length === 0 ? (
          <EmptyState
            compact
            illustration="search"
            title={p.ran ? 'No passages matched.' : 'Retrieved passages appear here.'}
            description={
              p.ran
                ? p.filterNote
                  ? `Nothing matched ${p.filterNote}. Loosen a filter or the required word.`
                  : 'Try a broader word or phrase.'
                : 'Type a query above and press Enter.'
            }
          />
        ) : (
          <ul className="sp-obs-cards" aria-label="Retrieved passages">
            {shown.map((h) => (
              <li key={h.chunk_id}>
                <PassageCard
                  ref={(el) => {
                    if (el) refs.current.set(h.chunk_id, el);
                    else refs.current.delete(h.chunk_id);
                  }}
                  hit={h}
                  words={words}
                  required={p.requiredWords}
                  selected={h.chunk_id === p.selectedId}
                  excluded={p.excluded.has(h.chunk_id)}
                  readOnly={p.readOnly}
                  readOnlyReason={READ_ONLY_REASON}
                  axis={p.axis}
                  spec={p.spec}
                  regionName={p.regionName}
                  onLike={p.onLike}
                  scoreNorm={norm(h)}
                  barColour={rampColour(1 - norm(h))}
                  tabIndex={h.chunk_id === tabbable ? 0 : -1}
                  onSelect={p.onSelect}
                  onNavigate={navigate}
                  onLocate={p.onLocate}
                  onRelated={p.onRelated}
                  onToggleExclude={p.onToggleExclude}
                />
              </li>
            ))}
          </ul>
        )}
        {p.hits.length > MAX_CARDS ? (
          <p className="sp-obs-more">
            Showing the first {MAX_CARDS} of {p.hits.length} passages.
          </p>
        ) : null}
      </div>
    </section>
  );
}
