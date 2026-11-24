import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { IconButton } from '../../../ui';
import { POS_LABEL } from '../api';
import { PANEL_GAP, outOfView, placePanel } from '../lib/place';
import type { Box } from '../lib/place';

export interface PhrasePanelProps {
  /** The selection's rectangle (viewport pixels), and the visible part of the sheet. */
  anchor: Box | null;
  bounds: Box | null;
  /** The phrase's words, each with its part of speech (null when the engine has not tagged it). */
  words: readonly { text: string; pos: string | null }[];
  /** Passages with a close match, of those checked. */
  matches: number;
  checked: number;
  loading: boolean;
  needsGroup: boolean;
  tooLong: boolean;
  /** The match being shown (0-based), or null before the first step. */
  step: number | null;
  /** What the match being shown says: the source and the matched words. */
  stepLabel: string | null;
  /** Why stepping is unavailable, when it is (no matches, focus mode...). */
  stepDisabledReason?: string;
  /** Dialogs and drawers are open: the panel keeps its state but steps out of the way. */
  hidden?: boolean;
  onStep: (dir: 1 | -1) => void;
  onBreak: () => void;
  /** Escape inside the panel: close it and give focus back to the sheet. */
  onClose?: () => void;
}

/**
 * The right-click menu of a selected phrase, the sibling of the word panel: the phrase's part-of-speech structure in
 * plain words, how many similar structures the passages hold, and steps through them. It opens only on a right-click
 * (or the Menu key) and never takes keyboard focus from the sheet by a click.
 */
export function PhrasePanel({
  anchor,
  bounds,
  words,
  matches,
  checked,
  loading,
  needsGroup,
  tooLong,
  step,
  stepLabel,
  stepDisabledReason,
  hidden,
  onStep,
  onBreak,
  onClose,
}: PhrasePanelProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number; side: string } | null>(null);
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
    words.length,
    step,
    loading,
    sizeTick,
    visible,
  ]);

  let summary: string;
  if (tooLong) summary = 'Select fewer words to find their structure in the passages.';
  else if (needsGroup) summary = 'Choose a paragraph group to find this structure in its passages.';
  else if (loading) summary = 'Looking in the passages…';
  else if (matches === 0) summary = 'No passage has a similar structure.';
  else
    summary = `${matches === 1 ? '1 similar structure' : `${matches} similar structures`} in ${checked} passages.`;

  return (
    <div
      ref={ref}
      className="cmp-pp"
      role="toolbar"
      aria-label="Phrase options"
      data-testid="compose-phrase-panel"
      data-side={place?.side}
      data-ready={place ? 'true' : undefined}
      hidden={!visible}
      style={
        place ? { left: place.left, top: place.top } : { left: 0, top: 0, visibility: 'hidden' }
      }
      // A click on the panel never moves focus off the sheet, and never drops the selection it is about.
      onMouseDown={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && onClose) {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <ol className="cmp-pp__words" aria-label="Structure">
        {words.map((w, i) => (
          <li key={`${i}:${w.text}`} className="cmp-pp__word">
            <span className="cmp-pp__text">{w.text}</span>
            <span className="cmp-pp__tag">{(w.pos && POS_LABEL[w.pos]) || 'word'}</span>
          </li>
        ))}
      </ol>
      <p className="cmp-pp__sum" data-testid="compose-phrase-summary" role="status">
        {summary}
      </p>
      <div className="cmp-pp__row">
        <IconButton
          icon="chevron-left"
          size="sm"
          label="Previous similar structure"
          disabledReason={stepDisabledReason}
          onClick={() => onStep(-1)}
        />
        <span className="cmp-pp__count" data-testid="compose-phrase-count">
          {step === null || matches === 0 ? `– of ${matches}` : `${step + 1} of ${matches}`}
        </span>
        <IconButton
          icon="chevron-right"
          size="sm"
          label="Next similar structure"
          disabledReason={stepDisabledReason}
          onClick={() => onStep(1)}
        />
        <span className="cmp-pp__sep" aria-hidden="true" />
        <IconButton icon="text-add" size="sm" label="Start a new page here" onClick={onBreak} />
      </div>
      {stepLabel ? (
        <p className="cmp-pp__was" data-testid="compose-phrase-match">
          {stepLabel}
        </p>
      ) : null}
    </div>
  );
}
