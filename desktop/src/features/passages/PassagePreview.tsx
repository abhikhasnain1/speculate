import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Button, Dialog, IconButton, Segmented, Select, toast } from '../../ui';
import { usePassagePreview, useSaveExclusions, useSources } from '../../api/queries';
import type {
  Chunking,
  Exclusions,
  PassageCard,
  PassageGap,
  PassageItem,
  PassageSection,
} from '../../api/types';
import { plural } from '../library/format';
import { useHostClaim } from '../library/hosts';
import { useBusyGuard } from '../library/common';
import {
  EMPTY_EXCLUSIONS,
  causeText,
  clearMarker,
  describeCounts,
  includeCause,
  includeLabel,
  isEmptyExclusions,
  itemAtOrAfter,
  leaveOutPassage,
  primaryCauses,
  sameExclusions,
  sectionTick,
  setEnd,
  setStart,
  sizeChoices,
  sizeValue,
  stepIndex,
  toggleSection,
} from './logic';
import { usePassagePreviewStore } from './store';
import type { PassagePreviewSeed } from './store';
import './passages.css';

const CARD_ESTIMATE = 150;
const GAP_ESTIMATE = 76;

const keyOf = (item: PassageItem) => `${item.kind}-${item.start}-${item.end}`;

/**
 * The passages of a book as they would be embedded, to read before anything is embedded. Switching the passage size
 * re-cuts the cards at once; what is left out is chosen by text (markers, sections, single passages), saved with the
 * source and reused by every database made from it.
 */
export function PassagePreview({
  open,
  onOpenChange,
  seed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  seed: PassagePreviewSeed;
}) {
  const allSources = useSources();
  const save = useSaveExclusions();
  const guard = useBusyGuard();

  const [sourceId, setSourceId] = useState(seed.sourceIds[0] ?? '');
  const [chunking, setChunking] = useState<Chunking>(seed.chunking ?? { mode: 'paragraph' });
  // What the creator has chosen so far, per source. `undefined` until the saved choices have been read.
  const [drafts, setDrafts] = useState<Record<string, Exclusions>>({});
  const [saved, setSaved] = useState<Record<string, Exclusions>>({});
  const lastGood = useRef<Record<string, Exclusions>>({});
  const [active, setActive] = useState(0);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);
  const focusOffset = useRef<number | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // The list's element comes and goes with the dialog; the effect below needs to know when a new one is there.
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const attachScroll = useCallback((el: HTMLDivElement | null) => {
    scrollRef.current = el;
    setScrollEl(el);
  }, []);

  useEffect(() => {
    if (!open) return;
    setSourceId(seed.sourceIds[0] ?? '');
    setChunking(seed.chunking ?? { mode: 'paragraph' });
    setDrafts({});
    setSaved({});
    lastGood.current = {};
    setActive(0);
    setStatus('');
    setError(null);
    focusOffset.current = null;
    // a new seed per open
  }, [open, seed]);

  const draft = drafts[sourceId];
  const query = usePassagePreview(open ? sourceId : undefined, chunking, draft, seed.model);
  const data = query.data && query.data.source_id === sourceId ? query.data : undefined;
  const items = useMemo<PassageItem[]>(() => data?.items ?? [], [data]);

  // The first answer for a source (no draft sent) carries its saved choices: they become the draft and the baseline.
  useEffect(() => {
    // Only an answer that is not about to be replaced: a cached one from before the last save would hide the saved choices.
    if (!data || query.isFetching || drafts[sourceId] !== undefined) return;
    setDrafts((d) => ({ ...d, [sourceId]: data.exclusions }));
    setSaved((s) => ({ ...s, [sourceId]: data.exclusions }));
    lastGood.current[sourceId] = data.exclusions;
  }, [data, query.isFetching, sourceId, drafts]);

  // A good answer for the current draft is the one to go back to if the next change cannot be applied.
  useEffect(() => {
    if (data && !query.isPlaceholderData && draft) lastGood.current[sourceId] = draft;
  }, [data, query.isPlaceholderData, draft, sourceId]);

  const edit = useCallback(
    (fn: (d: Exclusions) => Exclusions, keepAt?: number) => {
      if (!draft) return;
      focusOffset.current = keepAt ?? items[active]?.start ?? null;
      setError(null);
      // The button that was pressed may be gone after the change: focus stays in the list, so the keys keep working.
      const holder = document.activeElement;
      if (holder instanceof HTMLButtonElement && scrollRef.current?.contains(holder))
        scrollRef.current.focus({ preventScroll: true });
      setDrafts((all) => ({ ...all, [sourceId]: fn(all[sourceId] ?? EMPTY_EXCLUSIONS) }));
    },
    [draft, items, active, sourceId],
  );

  const virtualizer = useVirtualizer({
    count: items.length,
    // Off while the preview is closed: a virtualizer that is switched off forgets its scroll position (it would otherwise carry
    // the last visit's into the next one).
    enabled: open && scrollEl !== null,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => (items[i]?.kind === 'gap' ? GAP_ESTIMATE : CARD_ESTIMATE),
    getItemKey: (i) => (items[i] ? keyOf(items[i]!) : i),
    measureElement: (el) => el.getBoundingClientRect().height,
    overscan: 6,
  });

  // The list starts at the top each time the preview opens and for each source: the virtualizer would otherwise carry
  // the scroll position of the last visit (or the last book) into the new list.
  useEffect(() => {
    if (!open || !scrollEl) return;
    scrollEl.scrollTo({ top: 0 });
    virtualizer.scrollToOffset(0);
  }, [open, scrollEl, sourceId]);

  const choose = (next: Chunking) => {
    focusOffset.current = items[active]?.start ?? null;
    setChunking(next);
    setStatus('Cutting the passages again…');
  };

  // A new answer: keep the reader at the same place in the text, and say what changed.
  const settled = data && !query.isPlaceholderData ? data : undefined;
  useEffect(() => {
    if (!settled) return;
    setStatus(describeCounts(settled));
    if (focusOffset.current === null) return;
    const index = itemAtOrAfter(settled.items, focusOffset.current);
    focusOffset.current = null;
    setActive(index);
    virtualizer.scrollToIndex(index, { align: 'center' });
  }, [settled]);

  useEffect(() => {
    if (query.isError) setError((query.error as Error).message);
  }, [query.isError, query.error]);

  const goTo = (index: number) => {
    if (index < 0) return;
    setActive(index);
    virtualizer.scrollToIndex(index, { align: 'auto' });
  };

  const leaveOut = (card: PassageCard) => {
    setStatus(`Passage ${card.n} left out.`);
    edit((d) => leaveOutPassage(d, card), card.end);
  };
  const startsHere = (card: PassageCard) => {
    setStatus(`The story starts at passage ${card.n}.`);
    edit((d) => setStart(d, card), card.start);
  };
  const endsHere = (card: PassageCard) => {
    setStatus(`The story ends at passage ${card.n}.`);
    edit((d) => setEnd(d, card), card.end);
  };
  const putBack = (gap: PassageGap, index = 0) => {
    const cause = primaryCauses(gap)[index];
    if (!cause) return;
    setStatus('Put back.');
    edit((d) => includeCause(d, cause), gap.start);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
    const item = items[active];
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    let handled = true;
    if (key === 'ArrowDown') goTo(stepIndex(active, 1, items.length));
    else if (key === 'ArrowUp') goTo(stepIndex(active, -1, items.length));
    else if (key === 'PageDown') goTo(stepIndex(active, 8, items.length));
    else if (key === 'PageUp') goTo(stepIndex(active, -8, items.length));
    else if (key === 'Home') goTo(items.length ? 0 : -1);
    else if (key === 'End') goTo(items.length - 1);
    else if ((key === 'x' || key === 'Delete') && item?.kind === 'passage') leaveOut(item);
    else if (key === 's' && item?.kind === 'passage') startsHere(item);
    else if (key === 'e' && item?.kind === 'passage') endsHere(item);
    else if ((key === 'Enter' || key === 'i') && item?.kind === 'gap') putBack(item);
    else handled = false;
    if (handled) e.preventDefault();
  };

  const sectionOf = (s: PassageSection) => {
    const tick = sectionTick(draft ?? EMPTY_EXCLUSIONS, s);
    return tick;
  };

  const changedIds = Object.keys(drafts).filter(
    (id) => saved[id] && drafts[id] && !sameExclusions(drafts[id]!, saved[id]!),
  );
  const dirty = changedIds.length > 0;

  const confirm = () =>
    void guard.run(async () => {
      setError(null);
      try {
        const differing = new Set<string>();
        for (const id of changedIds) {
          const d = drafts[id]!;
          const out = await save.mutateAsync({ id, exclusions: isEmptyExclusions(d) ? null : d });
          out.databases.forEach((db) => differing.add(db.title));
        }
        seed.onApply?.({ chunking, changedSourceIds: changedIds });
        if (differing.size > 0)
          toast({
            title: 'Saved with the source',
            description: `${plural(differing.size, 'database')} (${[...differing].slice(0, 2).join(', ')}${differing.size > 2 ? ', …' : ''}) now differ${differing.size === 1 ? 's' : ''}. Update the passages from Databases.`,
            tone: 'success',
          });
        else if (changedIds.length > 0)
          toast({
            title: 'Saved with the source',
            description: 'Every database made from it will use this.',
            tone: 'success',
          });
        onOpenChange(false);
      } catch (e) {
        setError((e as Error).message);
      }
    });

  const sourceOptions = seed.sourceIds.map((id) => ({
    value: id,
    label: allSources.data?.find((s) => s.id === id)?.title ?? id,
  }));
  const markers = data?.markers;
  const busy = guard.busy;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={data?.title ? `Passages: ${data.title}` : 'Passages'}
      description="Read the passages as they would be embedded. Nothing is embedded until you confirm."
      className="psg-dialog"
      dirty={dirty}
      busy={busy}
      footer={
        <div className="psg-foot">
          <span className="psg-foot__note">
            {dirty ? 'What you leave out is saved with the source.' : ''}
          </span>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabledReason={!data ? 'The passages are still loading' : undefined}
            onClick={confirm}
            data-testid="psg-confirm"
          >
            {seed.confirmLabel ?? 'Use these passages'}
          </Button>
        </div>
      }
    >
      <div className="psg" data-testid="psg-panel">
        <div className="psg-bar">
          {sourceOptions.length > 1 ? (
            <div className="psg-bar__group">
              <span className="psg-bar__label">Book</span>
              <Select
                size="sm"
                className="psg-source"
                label="Book to look at"
                value={sourceId}
                onValueChange={(v) => {
                  focusOffset.current = null;
                  setSourceId(v);
                  setActive(0);
                }}
                options={sourceOptions}
              />
            </div>
          ) : null}
          <div className="psg-bar__group">
            <span className="psg-bar__label">Passage size</span>
            <Segmented
              size="sm"
              label="Passage size"
              value={sizeValue(chunking)}
              disabled={seed.lockChunking}
              onValueChange={(v) => {
                const next = sizeChoices(chunking).find((c) => c.value === v);
                if (next) choose(next.chunking);
              }}
              options={sizeChoices(chunking).map((c) => ({ value: c.value, label: c.label }))}
            />
            {seed.lockChunking ? (
              <span className="psg-bar__label">Fixed for this database.</span>
            ) : null}
          </div>
          <span
            className="psg-counts"
            aria-live="polite"
            aria-busy={query.isFetching}
            data-testid="psg-counts"
          >
            {query.isFetching && !data ? 'Cutting the passages…' : data ? describeCounts(data) : ''}
          </span>
          <Button
            size="sm"
            variant="ghost"
            icon="refresh"
            disabledReason={
              !draft || isEmptyExclusions(draft)
                ? 'Nothing is changed from the suggestions'
                : undefined
            }
            onClick={() => edit(() => EMPTY_EXCLUSIONS)}
          >
            Back to suggestions
          </Button>
        </div>

        {markers && (markers.start || markers.end) ? (
          <div className="psg-markers" data-testid="psg-markers">
            {markers.start ? (
              <span className="psg-marker">
                <span className="psg-marker__text" title={markers.start.excerpt}>
                  Story starts at “{markers.start.excerpt}”
                </span>
                <IconButton
                  icon="close"
                  size="sm"
                  label="Remove the start marker"
                  onClick={() => edit((d) => clearMarker(d, 'start'))}
                />
              </span>
            ) : null}
            {markers.end ? (
              <span className="psg-marker">
                <span className="psg-marker__text" title={markers.end.excerpt}>
                  Story ends at “{markers.end.excerpt}”
                </span>
                <IconButton
                  icon="close"
                  size="sm"
                  label="Remove the end marker"
                  onClick={() => edit((d) => clearMarker(d, 'end'))}
                />
              </span>
            ) : null}
          </div>
        ) : null}

        {data && data.stale.length > 0 ? (
          <p className="psg-note" role="status">
            {plural(data.stale.length, 'earlier choice')} no longer match the file and{' '}
            {data.stale.length === 1 ? 'was' : 'were'} ignored.
          </p>
        ) : null}
        {error ? (
          <p className="psg-error" role="alert" data-testid="psg-error">
            {error}{' '}
            {draft && lastGood.current[sourceId] && lastGood.current[sourceId] !== draft ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setError(null);
                  setDrafts((all) => ({ ...all, [sourceId]: lastGood.current[sourceId]! }));
                }}
              >
                Undo that change
              </Button>
            ) : null}
          </p>
        ) : null}

        <div className="psg-cols">
          <nav className="psg-outline" aria-label="Sections of the book">
            <div className="psg-outline__head">
              {data
                ? `${plural(data.outline.length, data.outline[0]?.kind === 'page' ? 'page' : data.outline[0]?.kind === 'chapter' ? 'chapter' : 'section')}`
                : 'Sections'}
            </div>
            <ul className="psg-outline__list" data-testid="psg-outline">
              {(data?.outline ?? []).map((s) => {
                const tick = sectionOf(s);
                return (
                  <li key={s.index} className="psg-sec" data-state={s.state}>
                    <input
                      type="checkbox"
                      className="psg-sec__box"
                      aria-label={`Include ${s.label}`}
                      checked={tick.checked}
                      ref={(el) => {
                        if (el) el.indeterminate = tick.indeterminate;
                      }}
                      disabled={Boolean(tick.disabledReason)}
                      title={tick.disabledReason}
                      onChange={() => edit((d) => toggleSection(d, s), s.start)}
                    />
                    <button
                      type="button"
                      className="psg-sec__label"
                      title={s.label}
                      onClick={() => goTo(itemAtOrAfter(items, s.start))}
                    >
                      {s.label}
                    </button>
                    <span className="psg-sec__meta">
                      {s.words.toLocaleString('en-US')} words
                      {s.state === 'partly' ? ' · partly left out' : ''}
                    </span>
                    {s.suggested && s.state !== 'in' ? (
                      <span className="psg-sec__why">{s.suggested.reason}</span>
                    ) : null}
                    {s.suggested && s.state === 'in' && s.put_back ? (
                      <span className="psg-sec__meta">Put back: {s.suggested.reason}</span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </nav>

          <div
            ref={attachScroll}
            className="psg-cards"
            tabIndex={0}
            aria-label="Passages, in reading order. Arrow keys move. X leaves a passage out, S marks where the story starts, E where it ends."
            data-testid="psg-list"
            data-autofocus
            onKeyDown={onKeyDown}
          >
            {items.length === 0 ? (
              <p className="psg-empty">
                {query.isError ? 'The passages could not be cut.' : 'Cutting the passages…'}
              </p>
            ) : (
              <div role="list" style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
                {virtualizer.getVirtualItems().map((v) => {
                  const item = items[v.index]!;
                  return (
                    <div
                      key={v.key}
                      role="listitem"
                      data-index={v.index}
                      ref={virtualizer.measureElement}
                      className="psg-row"
                      style={{ transform: `translateY(${v.start}px)` }}
                      onClick={() => setActive(v.index)}
                    >
                      {item.kind === 'passage' ? (
                        <Card
                          card={item}
                          active={v.index === active}
                          onLeaveOut={leaveOut}
                          onStarts={startsHere}
                          onEnds={endsHere}
                        />
                      ) : (
                        <Gap gap={item} active={v.index === active} onPutBack={putBack} />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        <p className="psg-keys">
          Keys, with the list focused: ↑ ↓ move · X leaves a passage out · S the story starts here ·
          E the story ends here · Enter puts a left-out part back.
        </p>
        <span className="sp-sr-only" role="status">
          {status}
        </span>
      </div>
    </Dialog>
  );
}

function Card({
  card,
  active,
  onLeaveOut,
  onStarts,
  onEnds,
}: {
  card: PassageCard;
  active: boolean;
  onLeaveOut: (c: PassageCard) => void;
  onStarts: (c: PassageCard) => void;
  onEnds: (c: PassageCard) => void;
}) {
  return (
    <article
      className="psg-card"
      data-active={active}
      aria-current={active ? 'true' : undefined}
      data-testid="psg-card"
      aria-label={`Passage ${card.n}`}
    >
      <span className="psg-card__n" aria-hidden="true">
        {card.n}
      </span>
      <div>
        <div className="psg-card__head">
          <span className="psg-card__words">
            {card.words.toLocaleString('en-US')} {card.words === 1 ? 'word' : 'words'}
          </span>
          {card.notes.map((n) => (
            <span key={n} className="psg-flag" data-testid="psg-flag">
              {n}
            </span>
          ))}
          <span className="psg-card__acts">
            <Button
              size="sm"
              variant="ghost"
              tabIndex={active ? 0 : -1}
              onClick={() => onStarts(card)}
            >
              Story starts here
            </Button>
            <Button
              size="sm"
              variant="ghost"
              tabIndex={active ? 0 : -1}
              onClick={() => onEnds(card)}
            >
              Story ends here
            </Button>
            <Button
              size="sm"
              variant="ghost"
              icon="eye-off"
              tabIndex={active ? 0 : -1}
              onClick={() => onLeaveOut(card)}
            >
              Leave out
            </Button>
          </span>
        </div>
        <p className="psg-card__text">{card.text.trimEnd()}</p>
      </div>
    </article>
  );
}

function Gap({
  gap,
  active,
  onPutBack,
}: {
  gap: PassageGap;
  active: boolean;
  onPutBack: (g: PassageGap, index: number) => void;
}) {
  const causes = primaryCauses(gap);
  const shown = causes.slice(0, 3);
  return (
    <div
      className="psg-gap"
      data-active={active}
      aria-current={active ? 'true' : undefined}
      data-testid="psg-gap"
    >
      <div>
        <div className="psg-gap__title">
          <span>Left out · {plural(gap.words, 'word')}</span>
          <span className="psg-gap__excerpt" title={gap.excerpt}>
            “{gap.excerpt}”
          </span>
        </div>
        {shown.map((c, i) => (
          <p key={`${c.kind}-${c.start}-${i}`} className="psg-gap__why">
            {causeText(c)}
          </p>
        ))}
        {causes.length > shown.length ? (
          <p className="psg-gap__why">and {causes.length - shown.length} more reasons.</p>
        ) : null}
      </div>
      <div className="psg-gap__acts">
        {shown.map((c, i) => (
          <Button
            key={`${c.kind}-${c.start}-${i}`}
            size="sm"
            variant="ghost"
            icon="eye"
            onClick={() => onPutBack(gap, i)}
          >
            {includeLabel(c)}
          </Button>
        ))}
      </div>
    </div>
  );
}

/** Mount in a screen (or the shell). Opens when openPassagePreview(seed) is called. */
export function PassagePreviewHost() {
  const active = useHostClaim('psg-panel');
  const { seed, close } = usePassagePreviewStore();
  if (!active) return null;
  return (
    <PassagePreview
      open={seed !== null}
      onOpenChange={(o) => !o && close()}
      seed={seed ?? { sourceIds: [] }}
    />
  );
}
