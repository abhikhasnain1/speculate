import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactElement } from 'react';
import { Badge, Button, Popover, SearchField, Skeleton } from '../../../ui';
import { useCandidateList } from '../api';
import type { WordQuery } from '../api';
import { posPlural } from '../api';
import type { CandidateItem, SteerIn } from '../deps';
import { filterCandidates } from '../lib/candidates';

export interface CandidateListProps {
  /** The word the list is for. Null: no group, so no list. */
  query: (WordQuery & { groupId: string }) | null;
  /** What opens the list (a button). */
  trigger: ReactElement;
  disabledReason?: string;
  /** The person chose a word: the same swap a click on it would make. */
  onPick: (form: string) => void;
  /** Where focus goes when the list closes (the sheet), instead of the trigger. */
  onCloseAutoFocus: (e: Event) => void;
  /** Steering is on (3C): the list is ranked toward the theme, and says so, with an easy way to turn it off. */
  steer?: { input: SteerIn; name: string; onOff: () => void } | null;
}

/**
 * The ranked, searchable list of the words a click could swap in. A popover opened only from the word panel, never in
 * the way of click-to-swap. The list is ranked by the engine in the order a click goes through (best passage first, then
 * the words most distinctive to the group); the search filters it as you type, Up and Down move through it, Enter
 * chooses and Escape closes. Choosing ends the list.
 *
 * The engine sends the first 500 words. When a group has more, the count still says how many there are, the end of the
 * list says the rest are reached by searching, and a search asks the engine, which looks through all of them.
 *
 * The ranking comes from the engine (`ranking` on the request): "source" by default, "theme" while steering is on (3C),
 * which softly re-ranks the same words toward the chosen theme. Each word then carries a small bar for how well it fits.
 */
export function CandidateList({
  query,
  trigger,
  disabledReason,
  onPick,
  onCloseAutoFocus,
  steer,
}: CandidateListProps) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const q = useCandidateList(open && query ? { ...query, steer: steer?.input ?? null } : null);
  const typed = text.trim();
  /** More words than the first page: a search has to go to the engine to reach the rest. */
  const partial = Boolean(q.data && q.data.total > q.data.items.length);
  const found = useCandidateList(
    open && query && partial && typed ? { ...query, steer: steer?.input ?? null, q: typed } : null,
  );
  // Until the engine answers, the loaded words that match are shown; its answer is filtered by what is typed now.
  const searched = partial && typed && found.data ? found.data : null;
  const items = useMemo(
    () => filterCandidates(searched?.items ?? q.data?.items ?? [], text),
    [searched, q.data, text],
  );
  const matching =
    searched && searched.query === typed.toLowerCase() ? searched.total : items.length;
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (!open) {
      setText('');
      setActive(0);
    }
  }, [open]);
  useEffect(() => setActive(0), [text]);
  useEffect(() => {
    list.current
      ?.querySelector<HTMLElement>(`#${CSS.escape(`${listId}-${active}`)}`)
      ?.scrollIntoView?.({ block: 'nearest' });
  }, [active, listId, items.length]);
  const pick = (item: CandidateItem | undefined) => {
    if (!item) return;
    setOpen(false);
    onPick(item.form);
  };
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    const n = items.length;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (n) setActive((a) => (a + 1) % n);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (n) setActive((a) => (a - 1 + n) % n);
    } else if (e.key === 'PageDown') {
      e.preventDefault();
      if (n) setActive((a) => Math.min(n - 1, a + 8));
    } else if (e.key === 'PageUp') {
      e.preventDefault();
      if (n) setActive((a) => Math.max(0, a - 8));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pick(items[active]);
    }
  };
  const noun = q.data ? posPlural(q.data.pos, q.data.total) : '';
  return (
    <Popover
      open={open && !disabledReason}
      onOpenChange={(o) => !disabledReason && setOpen(o)}
      trigger={trigger}
      side="bottom"
      align="end"
      label="All candidates for this word"
      className="cmp-cl-pop"
      onCloseAutoFocus={onCloseAutoFocus}
    >
      {/* A click in the list is not a click on the word panel: its "keep focus on the sheet" rule must not reach it. */}
      <div
        className="cmp-cl"
        data-testid="compose-candidates"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') e.stopPropagation();
        }}
      >
        <header className="cmp-cl__head">
          <strong className="cmp-cl__title">
            {q.data ? `Words for “${q.data.word}”` : 'Words'}
          </strong>
          <span className="cmp-cl__count" aria-live="polite">
            {q.isPending
              ? 'Loading…'
              : q.isError
                ? ''
                : typed
                  ? `${matching} of ${q.data?.total ?? 0} ${noun}`
                  : `${q.data?.total ?? 0} ${noun}`}
          </span>
        </header>
        <SearchField
          size="sm"
          value={text}
          onValueChange={setText}
          placeholder="Search these words"
          label="Search candidates"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={items.length ? `${listId}-${active}` : undefined}
          onKeyDown={onKey}
          autoFocus
        />
        {q.isError ? (
          <p className="cmp-cl__empty" role="alert">
            Could not load the candidates.
          </p>
        ) : q.isPending ? (
          <Skeleton width="100%" height={72} />
        ) : items.length === 0 ? (
          <p className="cmp-cl__empty">
            {text.trim() ? 'No word matches that.' : 'This group has no words for this one.'}
          </p>
        ) : (
          <ul
            ref={list}
            id={listId}
            className="cmp-cl__list"
            role="listbox"
            aria-label="Candidates, best first"
            data-testid="compose-candidates-list"
          >
            {items.map((c, i) => (
              <li
                key={c.form}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                className="cmp-cl__item"
                data-active={i === active || undefined}
                data-generated={c.generated || undefined}
                data-fit={c.form_match ? undefined : 'false'}
                onMouseMove={() => active !== i && setActive(i)}
                onClick={() => pick(c)}
              >
                <span className="cmp-cl__word">{c.form}</span>
                {c.lemma.toLowerCase() !== c.form.toLowerCase() ? (
                  <span className="cmp-cl__lemma">{c.lemma}</span>
                ) : null}
                {steer && c.fit != null ? (
                  <span
                    className="cmp-cl__fit"
                    title={`Fit with “${steer.name}” among these words`}
                    data-testid="compose-candidate-fit"
                    data-fit={c.fit.toFixed(2)}
                  >
                    <span style={{ width: `${Math.round(c.fit * 100)}%` }} />
                  </span>
                ) : null}
                <span className="cmp-cl__meta">
                  {c.generated ? (
                    <Badge tone="neutral">not in your sources</Badge>
                  ) : c.rank !== null ? (
                    `#${c.rank}`
                  ) : null}
                </span>
              </li>
            ))}
            {partial && !typed ? (
              <li
                className="cmp-cl__more"
                role="presentation"
                data-testid="compose-candidates-more"
              >
                The first {q.data?.items.length} of {q.data?.total}. Search to find any of the
                others.
              </li>
            ) : null}
          </ul>
        )}
        {steer ? (
          <p className="cmp-cl__foot cmp-cl__foot--steer" data-testid="compose-candidates-steer">
            <span>
              Leaning toward “{steer.name}”: the small bar is how well a word fits it. Choosing one
              swaps it in like a click.
            </span>
            <Button size="sm" variant="ghost" onClick={steer.onOff}>
              Turn off
            </Button>
          </p>
        ) : (
          <p className="cmp-cl__foot">
            Best passage first; within a passage, the words most distinctive to this group first.
            Choosing one swaps it in like a click.
          </p>
        )}
      </div>
    </Popover>
  );
}
