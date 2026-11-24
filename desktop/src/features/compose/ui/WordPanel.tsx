import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { IconButton } from '../../../ui';
import type { GroupMember } from '../deps';
import type { LastCycle } from '../session/useComposeSession';
import { PANEL_GAP, outOfView, placePanel } from '../lib/place';
import type { Box } from '../lib/place';
import type { ReactNode } from 'react';
import { CandidateStrip } from './CandidateStrip';
import { LanguageSection } from './LanguageSection';
import type { LanguageSectionProps } from './LanguageSection';

export interface WordPanelProps {
  /** The current word's rectangle (viewport pixels), and the visible part of the sheet. */
  anchor: Box | null;
  bounds: Box | null;
  /** The current word (its text now), part of speech, and the forms its group offers for it. */
  word: string;
  pos: string | null;
  forms: readonly string[];
  cycle: LastCycle | null;
  /** The original word when this word is a swap. */
  original: string | null;
  /** The passage the replacement came from, when this word is a swap and the passage is known. */
  source?: GroupMember;
  /**
   * The source passage card, carried by the panel itself when the passages pane is not on screen (focus mode).
   * "Show source passage" is then redundant and hidden.
   */
  sourceCard?: ReactNode;
  /** Why "Treat as" is unavailable, when it is. */
  treatDisabledReason?: string;
  /** Dialogs and drawers are open: the panel keeps its state but steps out of the way. */
  hidden?: boolean;
  /** The language line and tools under the candidate strip. Absent: the panel is as it was. */
  language?: LanguageSectionProps;
  /** Steering is on: a quiet line says so, with an easy off. Absent: the panel is as it was. */
  steering?: { name: string; onOff: () => void } | null;
  /** A steered swap is still being worked out: the candidate strip says "Loading…". */
  busy?: boolean;
  /** Escape inside the panel: close it and give focus back to the sheet. */
  onClose?: () => void;
  onStep: (dir: 1 | -1) => void;
  onRevert: () => void;
  onSource: () => void;
  onTreat: () => void;
  onBreak: () => void;
}

/**
 * The one contextual panel for a word, opened by right-click (or the Menu key, or Shift+F10). It merges the candidate
 * strip and the old right-click menu: candidates and previous/next, then revert, source, Treat as and a new page,
 * as icons with tooltips. It follows the current word, sits under its line (over it when there is no room) and never
 * takes keyboard focus from the sheet by a click.
 */
export function WordPanel({
  anchor,
  bounds,
  word,
  pos,
  forms,
  cycle,
  original,
  source,
  sourceCard,
  treatDisabledReason,
  hidden,
  language,
  steering,
  busy,
  onClose,
  onStep,
  onRevert,
  onSource,
  onTreat,
  onBreak,
}: WordPanelProps) {
  const ref = useRef<HTMLDivElement>(null);
  const wasId = useId();
  const [place, setPlace] = useState<{ left: number; top: number; side: string } | null>(null);
  // The source card loads its surrounding passages after it opens, and the language tools open and close: the panel
  // re-places itself whenever its size changes.
  const [sizeTick, setSizeTick] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setSizeTick((t) => t + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const visible = Boolean(anchor && bounds && !hidden && !outOfView(anchor, bounds));
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !anchor || !bounds) {
      setPlace(null);
      return;
    }
    const r = el.getBoundingClientRect();
    const p = placePanel({
      anchor,
      bounds,
      size: { w: r.width, h: r.height },
      view: { w: window.innerWidth, h: window.innerHeight },
      gap: PANEL_GAP,
    });
    setPlace((old) =>
      old && old.left === p.left && old.top === p.top && old.side === p.side ? old : p,
    );
  }, [
    anchor?.left,
    anchor?.top,
    anchor?.right,
    anchor?.bottom,
    bounds?.left,
    bounds?.top,
    bounds?.right,
    bounds?.bottom,
    word,
    cycle,
    original,
    source?.chunk_id,
    source?.rank,
    source?.page_start,
    Boolean(sourceCard),
    sizeTick,
    visible,
  ]);
  return (
    <div
      ref={ref}
      className="cmp-wp"
      data-side={place?.side}
      hidden={!visible}
      style={
        place ? { left: place.left, top: place.top } : { left: 0, top: 0, visibility: 'hidden' }
      }
      // A click on the panel never moves focus off the sheet: the arrow keys keep working.
      onMouseDown={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        // Escape from a control inside the panel (reached with Tab) closes the panel and returns to the sheet. A popover
        // opened from the panel (the candidate list) takes its own Escape first.
        if (
          e.key === 'Escape' &&
          onClose &&
          !(e.target instanceof Element && e.target.closest('[role="dialog"]'))
        ) {
          e.preventDefault();
          onClose();
        }
      }}
    >
      {/* The toolbar is the icons and the word's own lines: icon buttons only. The language tools hang under it in the same card. */}
      <div
        className="cmp-wp__bar"
        role="toolbar"
        aria-label="Word options"
        aria-describedby={original ? wasId : undefined}
        data-testid="compose-word-panel"
        data-side={place?.side}
        data-ready={place ? 'true' : undefined}
        hidden={!visible}
      >
        <div className="cmp-wp__row">
          <CandidateStrip
            word={word}
            pos={pos}
            forms={forms}
            cycle={cycle}
            onStep={onStep}
            steered={Boolean(steering)}
            busy={busy}
          />
          <span className="cmp-wp__sep" aria-hidden="true" />
          <IconButton
            icon="undo"
            size="sm"
            label={original ? `Revert word to “${original}”` : 'Revert word'}
            disabledReason={original ? undefined : 'This word has not been swapped'}
            onClick={onRevert}
          />
          {sourceCard ? null : (
            <IconButton
              icon="external-link"
              size="sm"
              label="Show source passage"
              disabledReason={original ? undefined : 'This word has not been swapped'}
              onClick={onSource}
            />
          )}
          <IconButton
            icon="type"
            size="sm"
            label="Treat as…"
            disabledReason={treatDisabledReason}
            onClick={onTreat}
          />
          <IconButton icon="text-add" size="sm" label="Start a new page here" onClick={onBreak} />
        </div>
        {steering ? (
          <p className="cmp-wp__steer" data-testid="compose-word-steer">
            <span>
              Leaning toward <strong>{steering.name}</strong>
            </span>
            <button type="button" className="cmp-link" onClick={steering.onOff}>
              Turn off
            </button>
          </p>
        ) : null}
        {original ? (
          <p className="cmp-wp__was" id={wasId} data-testid="compose-word-was">
            <span className="cmp-wp__cap">Was</span> <strong>{original}</strong>
            {source ? (
              <span className="cmp-wp__src">
                {' · '}
                {source.source_title} · #{source.rank}
                {source.page_start !== null ? ` · page ${source.page_start}` : ''}
              </span>
            ) : null}
          </p>
        ) : null}
        {sourceCard ? (
          <div className="cmp-wp__card" data-testid="compose-word-source">
            {sourceCard}
          </div>
        ) : null}
      </div>
      {language ? <LanguageSection {...language} /> : null}
    </div>
  );
}
