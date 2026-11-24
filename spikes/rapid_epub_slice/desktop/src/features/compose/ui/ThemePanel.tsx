import { useEffect, useId, useMemo, useState } from 'react';
import type { ReactElement } from 'react';
import { Button, IconButton, Popover, Select, Switch, Tooltip, cx } from '../../../ui';
import type { SelectOption } from '../../../ui';
import { useDebounced } from '../../observe/lib/hooks';
import { useDrift } from '../api';
import type { DriftOut, SteerIn } from '../deps';
import {
  choiceOf,
  driftBar,
  driftPending,
  driftReading,
  moverLabel,
  phrasesFromText,
} from '../lib/steer';
import type { SteerChoice } from '../lib/steer';
import type { Steering } from '../session/useSteering';

const NONE = 'none';
const PHRASES = 'phrases';
/** The version has to sit still this long before the meter is asked: swapping quickly does not start a measurement per click. */
const SETTLE_MS = 600;

export interface ThemePanelProps {
  steering: Steering;
  /** A paragraph group is chosen: its database's saved themes and labels are what swaps can lean toward. */
  hasGroup: boolean;
  /** The version the meter measures: absent for the untouched Original. */
  variant: { id: string; revision: number; swaps: number } | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Show the label next to the icon (there is room); otherwise it is the tooltip. */
  labelled: boolean;
  small?: boolean;
  /** Focus goes back to the sheet after the panel closes. */
  onCloseAutoFocus?: (e: Event) => void;
}

const valueOf = (c: SteerChoice | null): string =>
  !c ? NONE : c.kind === 'phrases' ? PHRASES : `${c.kind}:${c.id}`;

/**
 * "Theme": the one small panel for theme-steered swaps and the poem drift meter. It is opt-in and out of the way: a quiet
 * button in the bar, pressed while steering is on. Inside: choose a theme (a saved theme or label of the group's
 * library, or a few phrases typed on the spot), the switch that makes swaps lean toward it, and the meter that says
 * whether this version moved toward it more than random swapping would explain.
 */
export function ThemePanel({
  steering,
  hasGroup,
  variant,
  open,
  onOpenChange,
  labelled,
  small,
  onCloseAutoFocus,
}: ThemePanelProps) {
  const { state, name, on, missing } = steering;
  const trigger: ReactElement = labelled ? (
    <Button
      size="sm"
      variant="ghost"
      icon="sliders"
      aria-pressed={on}
      className={cx('cmp-tool', on && 'is-on')}
      data-testid="compose-theme-button"
      data-steering={on || undefined}
    >
      Steer by theme
    </Button>
  ) : (
    <IconButton
      icon="sliders"
      label={on ? `Steering by theme: ${name}` : 'Steer by theme'}
      pressed={on}
      size={small ? 'sm' : 'md'}
      data-testid="compose-theme-button"
      data-steering={on || undefined}
    />
  );
  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      trigger={trigger}
      side="bottom"
      align="end"
      label="Theme steering and drift"
      className="cmp-th-pop"
      onCloseAutoFocus={onCloseAutoFocus}
    >
      {/* Typing here is not a Compose shortcut: only Escape leaves the panel. */}
      <div
        className="cmp-th"
        data-testid="compose-theme"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') e.stopPropagation();
        }}
      >
        <Chooser steering={steering} hasGroup={hasGroup} />
        <Switch
          className="cmp-th__switch"
          checked={on}
          disabled={!state.choice || missing || !hasGroup}
          onCheckedChange={steering.setOn}
          label="Lean swaps toward this theme"
          description={
            state.choice && !missing
              ? 'A click and the candidate list favour words near it. Off, a click is as it always was.'
              : 'Choose a theme first.'
          }
        />
        <Meter steering={steering} variant={variant} open={open} />
      </div>
    </Popover>
  );
}

// ---------------------------------------------------------------------------------------------------- choosing a theme
function Chooser({ steering, hasGroup }: { steering: Steering; hasGroup: boolean }) {
  const { state, themes, labels, missing, loading } = steering;
  const choice = state.choice;
  const [typing, setTyping] = useState(choice?.kind === 'phrases');
  const [text, setText] = useState(choice?.kind === 'phrases' ? choice.phrases.join('\n') : '');
  const inputId = useId();
  useEffect(() => {
    if (choice?.kind === 'phrases') {
      setTyping(true);
      setText(choice.phrases.join('\n'));
    } else if (choice) setTyping(false);
  }, [choice]);
  const options = useMemo<SelectOption[]>(() => {
    const out: SelectOption[] = [{ value: NONE, label: 'No theme' }];
    for (const t of themes)
      out.push({ value: `theme:${t.id}`, label: t.name, description: 'Saved theme' });
    for (const l of labels)
      out.push({ value: `label:${l.id}`, label: l.name, description: 'Saved label' });
    out.push({
      value: PHRASES,
      label: 'Type phrases…',
      description: 'Describe a theme in your own words',
    });
    return out;
  }, [labels, themes]);
  const phrases = phrasesFromText(text);
  const same =
    choice?.kind === 'phrases' &&
    choice.phrases.length === phrases.length &&
    choice.phrases.every((p, i) => p === phrases[i]);
  const value = typing ? PHRASES : valueOf(choice);
  const onValue = (v: string) => {
    if (v === NONE) {
      setTyping(false);
      steering.choose(null);
    } else if (v === PHRASES) setTyping(true);
    else {
      setTyping(false);
      const [kind, id] = v.split(':') as ['theme' | 'label', string];
      const item = (kind === 'theme' ? themes : labels).find((x) => x.id === id);
      if (item) steering.choose(choiceOf(kind, item));
    }
  };
  if (!hasGroup)
    return (
      <p className="cmp-th__note" data-testid="compose-theme-nogroup">
        Choose a paragraph group first. Its library’s saved themes and labels are what swaps can
        lean toward.
      </p>
    );
  return (
    <div className="cmp-th__choose">
      <span className="cmp-th__cap" id={`${inputId}-cap`}>
        Theme
      </span>
      <Select
        label="Theme"
        size="sm"
        value={value}
        options={options}
        onValueChange={onValue}
        disabled={loading}
        className="cmp-th__select"
      />
      {missing ? (
        <p className="cmp-th__note" role="status" data-testid="compose-theme-missing">
          “{state.choice?.name || 'That theme'}” is not in this group’s library. Choose another.
        </p>
      ) : null}
      {typing ? (
        <form
          className="cmp-th__phrases"
          onSubmit={(e) => {
            e.preventDefault();
            if (phrases.length) steering.choose(choiceOf('phrases', { phrases }));
          }}
        >
          <label className="cmp-th__cap" htmlFor={inputId}>
            Phrases, one a line
          </label>
          <textarea
            id={inputId}
            className="cmp-th__input"
            rows={4}
            value={text}
            maxLength={1500}
            placeholder={'a ship between the stars\nthe hum of an engine\na city of glass and neon'}
            data-testid="compose-theme-phrases"
            onChange={(e) => setText(e.target.value)}
          />
          <span className="cmp-th__row">
            <span className="cmp-th__hint">
              Eight to twelve differently worded phrases steer best.
            </span>
            <Button
              size="sm"
              variant="secondary"
              type="submit"
              data-testid="compose-theme-use"
              disabledReason={
                phrases.length === 0
                  ? 'Type at least one phrase'
                  : same
                    ? 'These phrases are the theme already'
                    : undefined
              }
            >
              Use these
            </Button>
          </span>
        </form>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------- the meter
function Meter({
  steering,
  variant,
  open,
}: {
  steering: Steering;
  variant: ThemePanelProps['variant'];
  open: boolean;
}) {
  const { target, name } = steering;
  const swaps = variant?.swaps ?? 0;
  // ask only while the panel is open, for a version that has swaps and has settled
  const settled = useDebounced(variant?.revision ?? 0, SETTLE_MS);
  const settling = Boolean(variant) && settled !== variant?.revision;
  const ask: { id: string; revision: number; steer: SteerIn } | null =
    open && target && variant && swaps > 0 && !settling
      ? { id: variant.id, revision: variant.revision, steer: target }
      : null;
  const q = useDrift(ask);
  const data: DriftOut | undefined = q.data;
  if (!target) return null;
  const shown = swaps === 0 ? undefined : data;
  const reading = driftReading(
    swaps === 0
      ? ({ status: 'none', swaps: 0, threshold: 2 } as DriftOut)
      : q.isError
        ? undefined
        : shown,
    name,
  );
  const bar = shown?.status === 'ready' ? driftBar(shown) : null;
  const busy = settling || driftPending(shown) || (ask !== null && q.isPending);
  const failed = q.isError || shown?.status === 'failed';
  const progress =
    shown?.status === 'computing' && shown.progress && shown.progress.total > 1
      ? ` ${shown.progress.done} of ${shown.progress.total}`
      : '';
  return (
    <section
      className="cmp-th__meter"
      aria-label="Drift"
      data-testid="compose-drift"
      data-tone={failed ? 'failed' : reading.tone}
      aria-busy={busy || undefined}
    >
      <header className="cmp-th__head">
        <strong>Drift toward {name ? `“${name}”` : 'the theme'}</strong>
        <Tooltip content="How far this version moved along the theme, set against what random swaps of the same size would do. A noise unit is how much a random set of swaps usually moves the poem.">
          <span className="cmp-th__why" tabIndex={0} role="note" aria-label="What this measures">
            ?
          </span>
        </Tooltip>
      </header>
      {bar ? (
        <div
          className="cmp-th__bar"
          role="img"
          aria-label={reading.headline}
          data-outside={bar.outside || undefined}
          data-stale={busy || undefined}
          data-testid="compose-drift-bar"
        >
          <span
            className="cmp-th__band"
            style={{
              left: `${bar.bandLeft * 100}%`,
              width: `${(bar.bandRight - bar.bandLeft) * 100}%`,
            }}
            title="What random swaps of the same size do"
          />
          <span className="cmp-th__zero" style={{ left: `${bar.zero * 100}%` }} />
          <span className="cmp-th__mark" style={{ left: `${bar.marker * 100}%` }} />
        </div>
      ) : (
        <div className="cmp-th__bar cmp-th__bar--empty" aria-hidden="true" />
      )}
      <p className="cmp-th__says" aria-live="polite" data-testid="compose-drift-says">
        {failed
          ? 'The meter could not measure this version.'
          : busy
            ? `Measuring…${progress}`
            : reading.headline}
      </p>
      {failed ? (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => void q.refetch()}
          data-testid="compose-drift-retry"
        >
          Try again
        </Button>
      ) : null}
      {!busy && !failed && reading.detail ? <p className="cmp-th__meta">{reading.detail}</p> : null}
      {!busy && !failed && reading.caution ? (
        <p className="cmp-th__meta" data-testid="compose-drift-long">
          {reading.caution}
        </p>
      ) : null}
      {!busy && shown?.status === 'ready' && (shown.movers?.length ?? 0) > 0 ? (
        <div className="cmp-th__movers" data-testid="compose-drift-movers">
          <span className="cmp-th__cap">
            {shown.verdict === 'none'
              ? 'Swaps that stand out on their own'
              : 'Swaps that did the most'}
          </span>
          <ul>
            {shown.movers!.map((m) => (
              <li key={`${m.char_start}-${m.before}`}>
                <span className="cmp-th__swap">{moverLabel(m)}</span>
                <span className="cmp-th__units" title="Noise units for this swap alone">
                  {Math.abs(m.units).toFixed(1)} units
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <p className="cmp-th__foot">
        The model’s sense of closeness to the theme, not a fact about the poem.
      </p>
    </section>
  );
}
