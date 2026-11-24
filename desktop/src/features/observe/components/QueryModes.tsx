import { useId, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { useChunk } from '../../../api/queries';
import { useApi } from '../../../api/provider';
import { unwrap } from '../../../api/client';
import type { Group, RegionItem, RegionLevelName, SurpriseScope } from '../../../api/types';
import { Button, IconButton, Segmented, Select, toast } from '../../../ui';
import { firstWords } from '../lib/format';
import { MAX_BOTH, MAX_EXAMPLES, MIN_BOTH } from '../lib/query';
import { regionName } from '../lib/regions';
import {
  useObserveStore,
  type ExamplePassage,
  type ExampleSide,
  type ExamplesTray,
} from '../store';

/** The one-line hint under the bar for each way of searching. */
export const MODE_HINTS: Record<string, string> = {
  text: 'A word or phrase, matched by meaning. Write sea & grief to ask for passages about both.',
  arithmetic: 'Add and subtract ideas: sea + storm − calm. Change weights under Terms.',
  axis: 'Rank passages along a line from one idea to the other. The about box limits it to one subject.',
  both: 'Passages that match every term. Each card shows how well it matches each one.',
  examples:
    'Find more passages like the ones you pick, and unlike the ones you reject. The passages you picked never appear in the results.',
  contrast:
    'Find the passages that set the chosen sources apart. Only passages from those sources are ranked. For words instead, select a region or a filter and read the passages panel.',
  surprise: 'Find the outliers, the odd ones out: passages unlike what surrounds them.',
  bridge:
    'Find passages that sit between two regions of the map: their nearest neighbours split between both. Optionally pick the two regions.',
};

function isEnter(e: KeyboardEvent): boolean {
  return e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229;
}

// ---------------------------------------------------------------------------------------------- both

export function BothPanel({
  terms,
  readOnly,
  onChange,
  onSubmit,
}: {
  terms: readonly string[];
  readOnly: boolean;
  onChange(next: string[]): void;
  onSubmit(): void;
}) {
  return (
    <div className="sp-obs-qm-both" data-testid="both-panel">
      {terms.map((t, i) => (
        <div className="sp-obs-qm-both__term" key={i}>
          <input
            className="sp-obs-qm-input"
            value={t}
            readOnly={readOnly}
            placeholder={i === 0 ? 'sea' : i === 1 ? 'grief' : 'another idea'}
            aria-label={`Term ${i + 1}`}
            data-qm-focus={i === 0 ? '' : undefined}
            onChange={(e) => onChange(terms.map((x, j) => (j === i ? e.target.value : x)))}
            onKeyDown={(e) => isEnter(e) && onSubmit()}
          />
          {terms.length > MIN_BOTH ? (
            <IconButton
              icon="close"
              label={`Remove term ${i + 1}`}
              size="md"
              disabled={readOnly}
              onClick={() => onChange(terms.filter((_, j) => j !== i))}
            />
          ) : null}
          {i < terms.length - 1 ? (
            <span className="sp-obs-qm-both__and" aria-hidden="true">
              &amp;
            </span>
          ) : null}
        </div>
      ))}
      <Button
        size="sm"
        variant="secondary"
        icon="plus"
        disabled={readOnly || terms.length >= MAX_BOTH}
        onClick={() => onChange([...terms, ''])}
      >
        Add term
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- examples

/** One picked passage: the whole source title, the start of the passage, and a remove button. */
function ExampleRow({
  side,
  p,
  index,
  readOnly,
  onRemove,
}: {
  side: ExampleSide;
  p: ExamplePassage;
  index: number;
  readOnly: boolean;
  onRemove(): void;
}) {
  // A passage that came from a saved query has no text yet: it is fetched for the row only.
  const chunk = useChunk(p.text ? undefined : p.id);
  const text = p.text || chunk.data?.text || '';
  const title = chunk.data?.source_snapshot?.title ?? p.source_title;
  return (
    <li
      className="sp-obs-ex__row"
      data-side={side}
      data-testid={`example-chip-${side}`}
      title={`${title || `Passage ${index + 1}`}\n${text ? firstWords(text, 40) : p.id}`}
    >
      <span className="sp-obs-ex__num" aria-hidden="true">
        {index + 1}
      </span>
      <span className="sp-obs-ex__body">
        <span className="sp-obs-ex__source">{title || `Passage ${index + 1}`}</span>
        <span className="sp-obs-ex__excerpt">{text ? firstWords(text, 14) : 'Loading\u2026'}</span>
      </span>
      <IconButton
        icon="close"
        label={`Remove ${side === 'like' ? 'liked' : 'rejected'} passage ${index + 1}`}
        size="md"
        disabled={readOnly}
        onClick={onRemove}
      />
    </li>
  );
}

/** One of the two lists: a heading with its count, then the passages (or a line saying how to add one). */
function ExampleList({
  side,
  items,
  readOnly,
  onRemove,
}: {
  side: ExampleSide;
  items: readonly ExamplePassage[];
  readOnly: boolean;
  onRemove(id: string): void;
}) {
  const headId = useId();
  const like = side === 'like';
  return (
    <section className="sp-obs-ex__list" data-side={side} aria-labelledby={headId}>
      <h4 className="sp-obs-ex__label" id={headId} data-testid={`tray-${side}-count`}>
        {like ? 'Like' : 'Not like'} ({items.length} of {MAX_EXAMPLES})
      </h4>
      {items.length === 0 ? (
        <p className="sp-obs-ex__empty t-meta">
          {like ? (
            <>
              Use {'\u201c'}Like{'\u201d'} on a passage to add it here.
            </>
          ) : (
            <>
              Optional. Use {'\u201c'}Not like{'\u201d'} on a passage.
            </>
          )}
        </p>
      ) : (
        <ul className="sp-obs-ex__rows">
          {items.map((p, i) => (
            <ExampleRow
              key={p.id}
              side={side}
              p={p}
              index={i}
              readOnly={readOnly}
              onRemove={() => onRemove(p.id)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/** The two lists behind "Like these, not those", a saved-group loader, Clear and Run. */
export function ExamplesTrayPanel({
  tray,
  groups,
  readOnly,
  busy,
  onRun,
  onClear,
  onSaveLabel,
}: {
  tray: ExamplesTray;
  groups: readonly Group[];
  readOnly: boolean;
  busy: boolean;
  onRun(): void;
  /** Emptying the tray also takes the last results off the screen. */
  onClear?(): void;
  /** Saves the two lists as a label of the database (3B); absent: no button. */
  onSaveLabel?(): void;
}) {
  const api = useApi();
  const remove = useObserveStore((s) => s.removeExample);
  const clear = useObserveStore((s) => s.clearExamples);
  const setExamples = useObserveStore((s) => s.setExamples);
  const [loading, setLoading] = useState(false);
  const [pick, setPick] = useState('');
  const groupLabelId = useId();

  const loadGroup = async (id: string) => {
    if (loading) return;
    setPick(id);
    setLoading(true);
    try {
      const g = unwrap(await api.getGroup(id)).group;
      const members = (g.members ?? [])
        .filter((m) => !m.excluded)
        .slice(0, MAX_EXAMPLES)
        .map((m) => ({ id: m.chunk_id, text: m.text, source_title: m.source_title }));
      setExamples(tray.dbId, members, tray.unlike);
      toast({
        title: `Loaded ${members.length} passage${members.length === 1 ? '' : 's'} from \u201c${g.name}\u201d as examples.`,
        tone: 'success',
      });
    } catch (e) {
      toast({
        title: e instanceof Error && e.message ? e.message : 'The group could not be loaded.',
        tone: 'danger',
      });
    } finally {
      setLoading(false);
      setPick('');
    }
  };

  const empty = tray.like.length === 0 && tray.unlike.length === 0;
  return (
    <div className="sp-obs-ex" data-testid="examples-tray">
      <div className="sp-obs-ex__lists">
        <ExampleList
          side="like"
          items={tray.like}
          readOnly={readOnly}
          onRemove={(id) => remove('like', id)}
        />
        <ExampleList
          side="unlike"
          items={tray.unlike}
          readOnly={readOnly}
          onRemove={(id) => remove('unlike', id)}
        />
      </div>
      <div className="sp-obs-ex__foot">
        {groups.length > 0 ? (
          <div className="sp-obs-ex__field">
            <span className="sp-obs-ex__label" id={groupLabelId}>
              Use a saved group as examples
            </span>
            <Select
              wrap
              className="sp-obs-ex__groups"
              label="Use a saved group as examples"
              placeholder="Choose a saved group"
              size="md"
              value={pick}
              disabled={readOnly || loading}
              options={groups.map((g) => ({
                value: g.id,
                label: g.name,
                description: `${g.member_count - g.excluded_count} passages`,
              }))}
              onValueChange={(id) => void loadGroup(id)}
            />
          </div>
        ) : null}
        <div className="sp-obs-ex__buttons">
          <Button
            size="md"
            variant="ghost"
            disabled={readOnly || empty}
            onClick={() => {
              clear();
              onClear?.();
            }}
            data-testid="tray-clear"
          >
            Clear
          </Button>
          {onSaveLabel ? (
            <Button
              size="md"
              variant="secondary"
              icon="tag"
              disabled={readOnly || tray.like.length === 0}
              onClick={onSaveLabel}
              data-testid="tray-save-label"
              title="Save these as a label: every passage of the database is ranked by how much it is like them"
            >
              Save as label
            </Button>
          ) : null}
          <Button
            size="md"
            variant="primary"
            icon="search"
            loading={busy}
            disabled={readOnly}
            onClick={onRun}
            data-testid="tray-run"
          >
            Run
          </Button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- contrast

export interface SourceOption {
  id: string;
  title: string;
}

function SourceList({
  label,
  sources,
  chosen,
  readOnly,
  onChange,
  disabled,
}: {
  label: string;
  sources: readonly SourceOption[];
  chosen: readonly string[];
  readOnly: boolean;
  disabled?: boolean;
  onChange(next: string[]): void;
}) {
  return (
    <fieldset className="sp-obs-qm-books" disabled={disabled}>
      <legend>{label}</legend>
      <div className="sp-obs-qm-books__scroll">
        {sources.length === 0 ? <span className="t-meta">No sources loaded yet.</span> : null}
        {sources.map((s) => (
          <label key={s.id} className="sp-obs-check">
            <input
              type="checkbox"
              checked={chosen.includes(s.id)}
              disabled={readOnly}
              onChange={(e) =>
                onChange(e.target.checked ? [...chosen, s.id] : chosen.filter((x) => x !== s.id))
              }
            />
            <span>{s.title}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function ContrastPanel({
  sources,
  target,
  against,
  againstRest,
  readOnly,
  onTarget,
  onAgainst,
  onAgainstRest,
}: {
  sources: readonly SourceOption[];
  target: readonly string[];
  against: readonly string[];
  againstRest: boolean;
  readOnly: boolean;
  onTarget(next: string[]): void;
  onAgainst(next: string[]): void;
  onAgainstRest(rest: boolean): void;
}) {
  return (
    <div className="sp-obs-qm-contrast" data-testid="contrast-panel">
      <SourceList
        label="Find distinctive passages in"
        sources={sources}
        chosen={target}
        readOnly={readOnly}
        onChange={onTarget}
      />
      <div className="sp-obs-qm-contrast__against">
        <span className="sp-obs-qm-books__legend">Compared with</span>
        <Segmented<'rest' | 'chosen'>
          label="Compared with"
          size="sm"
          value={againstRest ? 'rest' : 'chosen'}
          disabled={readOnly}
          onValueChange={(v) => onAgainstRest(v === 'rest')}
          options={[
            { value: 'rest', label: 'The rest of the database' },
            { value: 'chosen', label: 'Chosen sources' },
          ]}
        />
        {againstRest ? null : (
          <SourceList
            label="Against these sources"
            sources={sources}
            chosen={against}
            readOnly={readOnly}
            onChange={onAgainst}
          />
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- bridges

const ANY_REGION = '__any__';

/** Bridges: how big the regions are, and optionally the two the passages must sit between. */
export function BridgePanel({
  regions,
  level,
  a,
  b,
  readOnly,
  onLevel,
  onA,
  onB,
}: {
  /** Every region of the database (both levels); empty while they are not ready. */
  regions: readonly RegionItem[];
  level: RegionLevelName;
  a: string;
  b: string;
  readOnly: boolean;
  onLevel(l: RegionLevelName): void;
  onA(v: string): void;
  onB(v: string): void;
}) {
  const here = regions.filter((r) => r.level === level).sort((x, y) => y.size - x.size);
  const options = [
    { value: ANY_REGION, label: 'Any region' },
    ...here.map((r) => ({
      value: String(r.id),
      label: regionName(r),
      description: `${r.size.toLocaleString()} passages`,
    })),
  ];
  const pick = (v: string, other: string) => (v === other ? '' : v);
  return (
    <div className="sp-obs-qm-bridge" data-testid="bridge-panel">
      {regions.length === 0 ? (
        <p className="t-meta" data-testid="bridge-unready">
          Bridges need the regions of the map, which are not ready yet. They appear here when the
          similarity layout has finished.
        </p>
      ) : null}
      <Segmented<RegionLevelName>
        label="Size of regions"
        size="sm"
        value={level}
        disabled={readOnly}
        onValueChange={(l) => {
          onLevel(l);
          onA('');
          onB('');
        }}
        options={[
          { value: 'coarse', label: 'Large regions' },
          { value: 'fine', label: 'Small regions' },
        ]}
      />
      <span className="sp-obs-qm-bridge__pick">
        <Select
          label="Between this region"
          size="sm"
          wrap
          value={a || ANY_REGION}
          disabled={readOnly || regions.length === 0}
          options={options}
          onValueChange={(v) => onA(v === ANY_REGION ? '' : pick(v, b))}
        />
        <span aria-hidden="true">and</span>
        <Select
          label="And this region"
          size="sm"
          wrap
          value={b || ANY_REGION}
          disabled={readOnly || regions.length === 0}
          options={options}
          onValueChange={(v) => onB(v === ANY_REGION ? '' : pick(v, a))}
        />
      </span>
      {(a === '') !== (b === '') ? (
        <p className="t-meta" data-testid="bridge-pair-note">
          Pick both regions to look between two, or neither to look between any.
        </p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- surprise

export function SurprisePanel({
  scope,
  near,
  readOnly,
  onScope,
  onNear,
  onSubmit,
}: {
  scope: SurpriseScope;
  near: string;
  readOnly: boolean;
  onScope(s: SurpriseScope): void;
  onNear(v: string): void;
  onSubmit(): void;
}) {
  return (
    <div className="sp-obs-qm-surprise" data-testid="surprise-panel">
      <Segmented<SurpriseScope>
        label="Outliers scope"
        size="sm"
        value={scope}
        disabled={readOnly}
        onValueChange={onScope}
        options={[
          { value: 'neighbours', label: 'Compared with nearby passages' },
          { value: 'book', label: 'Compared with the whole source' },
        ]}
      />
      <input
        className="sp-obs-qm-input"
        value={near}
        readOnly={readOnly}
        placeholder={'about… (optional)'}
        title="Only rank passages about this word"
        aria-label="Only passages about (optional)"
        data-qm-focus=""
        onChange={(e) => onNear(e.target.value)}
        onKeyDown={(e) => isEnter(e) && onSubmit()}
      />
    </div>
  );
}
