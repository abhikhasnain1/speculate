import { useRef, useState } from 'react';
import type { MustContain, MustContainMode } from '../../../api/types';
import { Button, IconButton, Segmented } from '../../../ui';
import { useElementSize } from '../lib/hooks';
import type { Chip } from './algebra';
import './filters.css';

/** Where the Must contain field stops being inline and moves behind a button. */
const INLINE_W = 520;

export const MUST_MAX = 200;

/** The draft of the Must contain field: what is typed, not yet applied. */
export interface MustDraft {
  text: string;
  mode: MustContainMode;
}

export const EMPTY_DRAFT: MustDraft = { text: '', mode: 'word' };

/** The applied value for a draft: null when it is blank. */
export function mustOf(d: MustDraft): MustContain | null {
  const text = d.text.trim().split(/\s+/).join(' ');
  return text === '' ? null : { text: text.slice(0, MUST_MAX), mode: d.mode };
}

export interface FilterBarProps {
  chips: readonly Chip[];
  draft: MustDraft;
  onDraft(next: MustDraft): void;
  /** Enter in the field: apply the draft and run the query again. */
  onApply(): void;
  /** Clear one chip (a field of the filters, or Must contain). */
  onClearChip(chip: Chip): void;
  readOnly: boolean;
}

/**
 * The row under the query bar: the Must contain field (inline at wide widths, behind a button when narrow) and one chip
 * for each active filter. Every chip clears with its x (the Filters panel has Clear all).
 */
export function FilterBar(p: FilterBarProps) {
  const root = useRef<HTMLDivElement>(null);
  const wide = useElementSize(root, { w: 900, h: 40 }).w >= INLINE_W;
  const [open, setOpen] = useState(false);
  const showField = wide || open || p.draft.text !== '';
  const hasMust = p.chips.some((c) => c.id === 'must');
  return (
    <div className="sp-flt-bar" ref={root} data-testid="filter-bar">
      {showField ? (
        <div className="sp-flt-must" data-testid="must-contain">
          <label className="sp-flt-must__field">
            <span className="t-meta">Must contain</span>
            <input
              value={p.draft.text}
              maxLength={MUST_MAX}
              readOnly={p.readOnly}
              placeholder="a word or phrase"
              aria-label="Must contain"
              data-testid="must-input"
              onChange={(e) => p.onDraft({ ...p.draft, text: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                  e.preventDefault();
                  p.onApply();
                }
              }}
            />
            {p.draft.text !== '' && !p.readOnly ? (
              <IconButton
                icon="close"
                label="Clear the required word"
                size="sm"
                onClick={() => {
                  p.onDraft(EMPTY_DRAFT);
                  if (hasMust) p.onClearChip({ id: 'must', field: 'must', text: '', full: '' });
                }}
              />
            ) : null}
          </label>
          <Segmented<MustContainMode>
            label="Must contain: match"
            size="sm"
            value={p.draft.mode}
            disabled={p.readOnly}
            onValueChange={(mode) => p.onDraft({ ...p.draft, mode })}
            options={[
              { value: 'word', label: 'Word' },
              { value: 'phrase', label: 'Phrase' },
            ]}
          />
        </div>
      ) : (
        <Button
          size="sm"
          variant="secondary"
          icon="plus"
          disabled={p.readOnly}
          data-testid="must-open"
          onClick={() => setOpen(true)}
        >
          Must contain
        </Button>
      )}
      {p.chips.length > 0 ? (
        <ul className="sp-flt-chips" aria-label="Active filters" data-testid="filter-chips">
          {p.chips.map((c) => (
            <li
              key={c.id}
              className={`sp-flt-chip${c.id === 'must' ? ' sp-flt-chip--must' : ''}`}
              data-testid="filter-chip"
              data-chip={c.id}
              title={c.full}
            >
              <span className="sp-flt-chip__text">{c.text}</span>
              <IconButton
                icon="close"
                size="sm"
                label={`Remove filter ${c.full}`}
                disabled={p.readOnly}
                onClick={() => p.onClearChip(c)}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
