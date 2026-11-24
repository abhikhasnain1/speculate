import { useId, useState } from 'react';
import '../labels.css';
import { useDeleteLabel, useLabel, useChunk, usePatchLabel } from '../../../api/queries';
import type { LabelPassage, LabelScoresOut, SavedLabel } from '../../../api/types';
import {
  Button,
  ConfirmDialog,
  Icon,
  IconButton,
  Menu,
  OverflowMenu,
  Segmented,
  Select,
  Skeleton,
  Slider,
  Switch,
  toast,
  type MenuAction,
} from '../../../ui';
import { firstWords, plural } from '../lib/format';
import {
  CONFIDENCE_TITLE,
  SEED_NOTE,
  evidenceText,
  ordinal,
  passesThreshold,
  percentileText,
  sideOf,
  wantsCounterExamples,
  withExample,
  type ActiveLabel,
} from '../lib/labels';

const NONE = '__none__';

export interface LabelsSectionProps {
  dbId: string;
  labels: readonly SavedLabel[];
  loading: boolean;
  error?: string;
  onRetry?(): void;
  active: ActiveLabel | null;
  onActive(next: ActiveLabel | null): void;
  /** The label's scores for every passage, the counts and the top and bottom passages. */
  scores: {
    data: LabelScoresOut | undefined;
    loading: boolean;
    error?: string;
    onRetry(): void;
  };
  /** The passages ticked in "Like these, not those": what "From the examples" would save. */
  tray: { like: number; unlike: number };
  onNewFromTray(): void;
  onNewFromTag(): void;
  onRename(label: SavedLabel): void;
  /** The map is coloured by the label. */
  colouring: boolean;
  onColouring(on: boolean): void;
  selectedId: string;
  onSelect(id: string): void;
}

/** One passage of the top or bottom list: where it ranks, a few words, and what to do with it. */
function ScoreRow({
  p,
  side,
  selected,
  busy,
  onSelect,
  onSide,
}: {
  p: LabelPassage;
  side: 'like' | 'unlike' | null;
  selected: boolean;
  busy: boolean;
  onSelect(): void;
  onSide(side: 'like' | 'unlike'): void;
}) {
  return (
    <li
      className="sp-lbl-row"
      data-testid="label-row"
      data-selected={selected || undefined}
      data-side={side ?? undefined}
    >
      <button
        type="button"
        className="sp-lbl-row__main"
        aria-pressed={selected}
        onClick={onSelect}
        title="Show this passage on the map"
      >
        <span className="sp-lbl-row__head">
          <span className="sp-lbl-row__pct" data-testid="label-row-pct">
            {percentileText(p.percentile)}
          </span>
          <span className="sp-lbl-row__source t-meta" title={p.source_title}>
            {p.source_title}
          </span>
        </span>
        <span className="sp-lbl-row__text">{firstWords(p.text, 26)}</span>
      </button>
      <span className="sp-lbl-row__acts">
        <Button
          size="sm"
          variant="ghost"
          disabled={busy || side === 'like'}
          onClick={() => onSide('like')}
          data-testid="label-add-like"
          title="Add this passage to the label's examples"
        >
          Like
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy || side === 'unlike'}
          onClick={() => onSide('unlike')}
          data-testid="label-add-unlike"
          title="Add this passage to the label's counter-examples"
        >
          Not like
        </Button>
      </span>
    </li>
  );
}

/** One example or counter-example of the label, with a remove button. */
function ExampleRow({
  id,
  side,
  busy,
  onRemove,
}: {
  id: string;
  side: 'like' | 'unlike';
  busy: boolean;
  onRemove(): void;
}) {
  const chunk = useChunk(id);
  const title = chunk.data?.source_snapshot?.title ?? '';
  const text = chunk.data?.text ?? '';
  return (
    <li
      className="sp-lbl-ex"
      data-side={side}
      data-testid={`label-example-${side}`}
      tabIndex={0}
      aria-keyshortcuts="Delete"
      onKeyDown={(e) => {
        // Delete on the focused example (not on its button) takes it out, as the remove button does.
        if (e.key === 'Delete' && e.target === e.currentTarget && !busy) {
          e.preventDefault();
          onRemove();
        }
      }}
    >
      <span className="sp-lbl-ex__body">
        <span className="sp-lbl-ex__source t-meta">{title || 'Passage'}</span>
        <span className="sp-lbl-ex__text">{text ? firstWords(text, 14) : 'Loading…'}</span>
      </span>
      <IconButton
        icon="close"
        size="md"
        label={`Remove from the ${side === 'like' ? 'examples' : 'counter-examples'}`}
        disabled={busy}
        onClick={onRemove}
      />
    </li>
  );
}

/**
 * Saved labels, in the passages panel: pick a label (it colours and filters the map), see how it was made and how sure it
 * is, the top and bottom ten passages it ranks, and edit it by adding or removing examples. A score is a ranking, shown as
 * a percentile within this database; it is never a probability.
 */
export function LabelsSection(p: LabelsSectionProps) {
  const [open, setOpen] = useState(() => p.active !== null || p.labels.length === 0);
  const [which, setWhich] = useState<'top' | 'bottom'>('top');
  const [showExamples, setShowExamples] = useState(false);
  const [deleting, setDeleting] = useState<SavedLabel | null>(null);
  const bodyId = useId();
  const patch = usePatchLabel();
  const del = useDeleteLabel();
  const activeLabel = p.labels.find((l) => l.id === p.active?.id) ?? null;
  const detail = useLabel(activeLabel?.id);
  const full = detail.data ?? activeLabel;
  const s = p.scores.data;
  const threshold = p.active?.threshold ?? 0;
  const passing = s ? passesThreshold(s.percentile, threshold) : 0;
  const rows = s ? (which === 'top' ? s.top : s.bottom) : [];

  const pick = (id: string) => {
    if (id === NONE) {
      p.onActive(null);
      p.onColouring(false);
      return;
    }
    p.onActive({ id, threshold: 0 });
    p.onColouring(true);
    setOpen(true);
  };

  const edit = (fields: { like: string[]; unlike: string[] }, done?: string) => {
    if (!activeLabel || patch.isPending) return;
    patch
      .mutateAsync({ id: activeLabel.id, fields })
      .then(() => {
        if (done) toast({ title: done, tone: 'success' });
      })
      .catch((e: unknown) =>
        toast({
          title: e instanceof Error && e.message ? e.message : 'The label could not be changed.',
          tone: 'danger',
        }),
      );
  };
  const put = (id: string, side: 'like' | 'unlike' | null) => {
    if (!full) return;
    const next = withExample(full, id, side);
    if (!next) return;
    edit(
      next,
      side === 'like'
        ? 'Added to the examples. The label is scored again.'
        : side === 'unlike'
          ? 'Added to the counter-examples. The label is scored again.'
          : 'Removed. The label is scored again.',
    );
  };

  const removeLabel = () => {
    const target = deleting;
    if (!target || del.isPending) return;
    del
      .mutateAsync(target.id)
      .then(() => {
        if (p.active?.id === target.id) {
          p.onActive(null);
          p.onColouring(false);
        }
        setDeleting(null);
        toast({ title: `Deleted the label “${target.name}”.`, tone: 'success' });
      })
      .catch((e: unknown) =>
        toast({
          title: e instanceof Error && e.message ? e.message : 'The label could not be deleted.',
          tone: 'danger',
        }),
      );
  };

  const newActions: MenuAction[] = [
    {
      id: 'tray',
      label:
        p.tray.like > 0
          ? `From the examples I picked (${p.tray.like} like, ${p.tray.unlike} not like)`
          : 'From the examples I picked',
      disabledReason: p.tray.like > 0 ? undefined : 'Pick passages with Like in a search first',
    },
    { id: 'tag', label: 'From a book tag or field…' },
  ];
  const menuActions: MenuAction[] = [
    { id: 'rename', label: 'Rename…', icon: 'edit' },
    { id: 'delete', label: 'Delete label', icon: 'trash', danger: true },
  ];

  return (
    <section
      className="sp-lbl"
      aria-label="Labels"
      data-testid="labels-panel"
      data-open={open || undefined}
    >
      <button
        type="button"
        className="sp-obs-sec__toggle"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((v) => !v)}
        data-testid="labels-toggle"
        title="A label ranks every passage by how much it is like passages you picked, and can colour and filter the map."
      >
        <Icon name={open ? 'chevron-down' : 'chevron-right'} size={16} />
        <span className="sp-obs-sec__title">Labels</span>
        <span className="sp-obs-sec__note t-meta">
          {activeLabel
            ? activeLabel.name
            : p.labels.length > 0
              ? plural(p.labels.length, 'saved label')
              : 'learned from examples'}
        </span>
      </button>
      {open ? (
        <div className="sp-obs-sec__body sp-lbl__body" id={bodyId}>
          {p.error ? (
            <p
              className="sp-obs-notice sp-obs-notice--error"
              role="alert"
              data-testid="labels-error"
            >
              {p.error}{' '}
              {p.onRetry ? (
                <Button size="sm" variant="secondary" onClick={p.onRetry}>
                  Try again
                </Button>
              ) : null}
            </p>
          ) : null}
          <div className="sp-lbl__pick">
            {p.labels.length > 0 ? (
              <Select
                label="Label on the map"
                size="md"
                wrap
                className="sp-lbl__select"
                value={activeLabel?.id ?? NONE}
                options={[
                  { value: NONE, label: 'No label' },
                  ...p.labels.map((l) => ({
                    value: l.id,
                    label: l.name,
                    description: evidenceText(l),
                  })),
                ]}
                onValueChange={pick}
              />
            ) : null}
            <Menu
              actions={newActions}
              onAction={(id) => (id === 'tray' ? p.onNewFromTray() : p.onNewFromTag())}
              align="end"
            >
              <Button size="md" variant="secondary" icon="plus" data-testid="label-new">
                New label
              </Button>
            </Menu>
          </div>
          {p.loading && p.labels.length === 0 ? (
            <Skeleton height={12} width="60%" />
          ) : p.labels.length === 0 ? (
            <p className="t-meta sp-lbl__empty" data-testid="labels-empty">
              A label ranks every passage by how much it is like passages you pick. Search, then use
              {' “'}Like{'”'} on passages that are what you mean and {'“'}Not like{'”'} on close
              passages that are not, then save them here. Or start from a book tag.
            </p>
          ) : null}
          {activeLabel && full ? (
            <div className="sp-lbl__active" data-testid="label-active" data-label={activeLabel.id}>
              <div className="sp-lbl__title">
                <h4 className="sp-lbl__name" title={activeLabel.description || activeLabel.name}>
                  {activeLabel.name}
                </h4>
                <OverflowMenu
                  label="Label actions"
                  actions={menuActions}
                  onAction={(id) =>
                    id === 'rename' ? p.onRename(activeLabel) : setDeleting(activeLabel)
                  }
                />
              </div>
              <p className="sp-lbl__evidence t-meta" data-testid="label-evidence">
                {evidenceText(activeLabel)}
              </p>
              {s ? (
                <div
                  className="sp-lbl__sure"
                  data-testid="label-confidence"
                  data-level={s.confidence.level}
                >
                  <strong>{CONFIDENCE_TITLE[s.confidence.level]}</strong>
                  {s.confidence.notes.map((n) => (
                    <p key={n} className="t-meta">
                      {n}
                    </p>
                  ))}
                  {s.counts.gone > 0 ? (
                    <p className="t-meta" data-testid="label-gone">
                      {plural(s.counts.gone, 'example')} no longer in this database{' '}
                      {s.counts.gone === 1 ? 'is' : 'are'} ignored.
                    </p>
                  ) : null}
                  {s.counts.licence > 0 ? (
                    <p className="t-meta">
                      {plural(s.counts.licence, 'example')} that looks like licence text was left
                      out.
                    </p>
                  ) : null}
                </div>
              ) : null}
              {activeLabel.seed ? (
                <p className="t-meta" data-testid="label-seed-note">
                  {SEED_NOTE}
                </p>
              ) : null}
              <Switch
                label="Colour the map by this label"
                description="Passages that rank higher are drawn in a stronger colour."
                checked={p.colouring}
                onCheckedChange={p.onColouring}
              />
              <div className="sp-lbl__thr" data-testid="label-threshold">
                <ThresholdSlider
                  value={threshold}
                  onChange={(t) => p.onActive({ id: activeLabel.id, threshold: t })}
                  disabled={!s}
                />
                <p className="t-meta" role="status" data-testid="label-threshold-note">
                  {threshold === 0
                    ? 'Every passage is shown. Move the slider to dim the lower ranked ones.'
                    : s
                      ? `${passing} of ${s.passage_count} passages rank at the ${ordinal(threshold)} percentile or higher; the rest are dimmed.`
                      : ''}
                </p>
              </div>
              {p.scores.error ? (
                <p
                  className="sp-obs-notice sp-obs-notice--error"
                  role="alert"
                  data-testid="label-scores-error"
                >
                  {p.scores.error}{' '}
                  <Button size="sm" variant="secondary" onClick={p.scores.onRetry}>
                    Try again
                  </Button>
                </p>
              ) : p.scores.loading && !s ? (
                <div role="status" className="sp-lbl__wait">
                  <Skeleton height={12} width="70%" />
                  <Skeleton height={12} width="50%" />
                </div>
              ) : s ? (
                <>
                  <div className="sp-lbl__which">
                    <Segmented<'top' | 'bottom'>
                      label="Passages to show"
                      size="sm"
                      value={which}
                      onValueChange={setWhich}
                      options={[
                        { value: 'top', label: `Top ${s.top.length}` },
                        { value: 'bottom', label: `Bottom ${s.bottom.length}` },
                      ]}
                    />
                    <span className="t-meta">
                      {which === 'top'
                        ? 'What the label ranks highest. Add Not like for any that miss.'
                        : 'What the label ranks lowest. Add Like for any that belong.'}
                    </span>
                  </div>
                  <ul
                    className="sp-lbl__rows"
                    aria-label={which === 'top' ? 'Top passages' : 'Bottom passages'}
                    data-testid={which === 'top' ? 'label-top' : 'label-bottom'}
                    aria-busy={patch.isPending}
                  >
                    {rows.map((r) => (
                      <ScoreRow
                        key={r.chunk_id}
                        p={r}
                        side={sideOf(full, r.chunk_id)}
                        selected={p.selectedId === r.chunk_id}
                        busy={patch.isPending}
                        onSelect={() => p.onSelect(r.chunk_id)}
                        onSide={(side) => put(r.chunk_id, side)}
                      />
                    ))}
                  </ul>
                  {wantsCounterExamples(s) ? (
                    <p className="t-meta" data-testid="label-ask-counter">
                      No counter-examples yet. Use {'“'}Not like{'”'} on a top passage that misses:
                      it sharpens the label more than another example does.
                    </p>
                  ) : null}
                </>
              ) : null}
              <div className="sp-lbl__edit">
                <Button
                  size="sm"
                  variant="ghost"
                  iconRight={showExamples ? 'chevron-up' : 'chevron-down'}
                  onClick={() => setShowExamples((v) => !v)}
                  aria-expanded={showExamples}
                  data-testid="label-examples-toggle"
                >
                  {showExamples
                    ? 'Hide examples'
                    : `Edit examples (${activeLabel.like_count + activeLabel.unlike_count})`}
                </Button>
              </div>
              {showExamples ? (
                <div className="sp-lbl__examples" data-testid="label-examples">
                  {(['like', 'unlike'] as const).map((side) => {
                    const ids = (side === 'like' ? full.like : full.unlike) ?? [];
                    return (
                      <section key={side} className="sp-lbl__side" data-side={side}>
                        <h5 className="sp-lbl__sidehead t-label">
                          {side === 'like' ? 'Examples' : 'Counter-examples'} ({ids.length})
                        </h5>
                        {ids.length === 0 ? (
                          <p className="t-meta">
                            {side === 'like'
                              ? activeLabel.seed
                                ? 'None picked by hand. The tagged books stand in.'
                                : 'None.'
                              : 'None yet.'}
                          </p>
                        ) : (
                          <ul className="sp-lbl__exlist">
                            {ids.map((id) => (
                              <ExampleRow
                                key={id}
                                id={id}
                                side={side}
                                busy={patch.isPending}
                                onRemove={() => put(id, null)}
                              />
                            ))}
                          </ul>
                        )}
                      </section>
                    );
                  })}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete label"
        description={`Delete the label “${deleting?.name ?? ''}”? Its examples and scores are removed. Your passages and groups are not touched.`}
        confirmLabel="Delete label"
        danger
        onConfirm={removeLabel}
      />
    </section>
  );
}

/** The score threshold: from the 0th (no filter) to the 99th percentile. */
function ThresholdSlider({
  value,
  onChange,
  disabled,
}: {
  value: number;
  onChange(v: number): void;
  disabled?: boolean;
}) {
  return (
    <Slider
      label="Only passages at or above"
      value={value}
      onValueChange={onChange}
      min={0}
      max={99}
      step={1}
      disabled={disabled}
      formatValue={(v) => (v === 0 ? 'every passage' : `${ordinal(v)} percentile`)}
    />
  );
}
