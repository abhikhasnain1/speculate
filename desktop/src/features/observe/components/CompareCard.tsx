import { useId, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import type { CompareCell, Hit, QuerySpec } from '../../../api/types';
import { Badge, Button, IconButton, Skeleton, cx } from '../../../ui';
import { effectiveH, type Box } from '../lib/board';
import { useElementSize, useTextOverflows } from '../lib/hooks';
import { letter, type CellConfig, type SharedInfo } from '../lib/compare';
import {
  axisValueTitle,
  displayQuery,
  friendlyQuery,
  pageText,
  plural,
  scoreFor,
  termScoresText,
} from '../lib/format';
import { shortQuery } from '../lib/names';
import { sharedColour } from '../lib/palette';

const MAX_ROWS = 60;
/** A passage is clamped to this many lines at the least; a card with room to spare allows more. */
export const MIN_CLAMP_LINES = 3;
const MAX_CLAMP_LINES = 12;
/** Height of a row's own chrome (its title line, padding, border, the Show more button) in px. */
const ROW_CHROME = 80;
const TEXT_LINE = 18;

/** How many lines of a passage a card shows before it clamps: more when the card is tall and holds few passages. */
export function clampLinesFor(bodyHeight: number, rows: number): number {
  if (bodyHeight <= 0 || rows <= 0) return MIN_CLAMP_LINES;
  const spare = Math.floor((bodyHeight / rows - ROW_CHROME) / TEXT_LINE);
  return Math.min(Math.max(spare, MIN_CLAMP_LINES), MAX_CLAMP_LINES);
}

export interface CompareCardProps {
  index: number;
  cfg: CellConfig;
  box: Box;
  dbTitle: string;
  result: CompareCell | undefined;
  failed: boolean;
  dragging: boolean;
  showOverlap: boolean;
  shared: ReadonlyMap<string, SharedInfo>;
  selectedId: string;
  /** Source titles by source id, for a Contrast cell's header before the engine answers. */
  titles?: Readonly<Record<string, string>>;
  onSelect(chunkId: string): void;
  /** Adds a passage to the examples for "Like these, not those". */
  onLike?(dbId: string, hit: Hit, side: 'like' | 'unlike'): void;
  onRetry(): void;
  /** Save the passages as a paragraph group. Absent for a card that already is a saved group. */
  onSave?(): void;
  /** Open the passages in Compose (saving them as a group first when they are not one). */
  onCompose?(): void;
  onDuplicate(): void;
  onRemove(): void;
  onToggleCollapsed(): void;
  onGesture(e: PointerEvent<HTMLElement>, kind: 'move' | 'resize'): void;
  onGestureMove(e: PointerEvent<HTMLElement>): void;
  onGestureEnd(e: PointerEvent<HTMLElement>): void;
  onKey(e: KeyboardEvent<HTMLElement>): void;
}

/** One cell on the Compare board: a card you can drag by its header, resize from its corner, collapse and remove. */
export function CompareCard(p: CompareCardProps) {
  const { index, cfg, box, result: res } = p;
  // until the engine answers (or if it cannot) the header still says what the cell is
  const title =
    friendlyQuery(res?.display ?? '') ||
    (cfg.kind === 'query' ? shortQuery(displayQuery(cfg.spec, p.titles), 8) : 'Saved group');
  const hintId = useId();
  const h = effectiveH(box);
  const rowsRef = useRef<HTMLUListElement>(null);
  const rowsBox = useElementSize(rowsRef, { w: 0, h: 0 });
  const shownRows = res ? Math.min(res.results.length, MAX_ROWS) : 0;
  const lines = clampLinesFor(rowsBox.h, shownRows);
  // Save and Compose need loaded passages: say why they are off while loading, after an error and for an empty cell.
  const noPassages = p.failed
    ? 'These passages could not be loaded'
    : !res
      ? 'Wait for the passages to load'
      : res.results.length === 0
        ? 'There are no passages to use'
        : undefined;
  return (
    <section
      className={cx(
        'sp-obs-ccard',
        box.collapsed && 'sp-obs-ccard--collapsed',
        p.dragging && 'sp-obs-ccard--dragging',
      )}
      style={{
        ['--x' as string]: box.x,
        ['--y' as string]: box.y,
        ['--w' as string]: box.w,
        ['--h' as string]: h,
      }}
      data-testid="compare-cell"
      data-index={index}
      data-x={box.x}
      data-y={box.y}
      data-w={box.w}
      data-h={h}
      data-collapsed={box.collapsed}
      aria-label={`Cell ${letter(index)}: ${res?.display ? friendlyQuery(res.display) : 'loading'}`}
    >
      <header
        className="sp-obs-ccard__head"
        data-testid="card-head"
        tabIndex={0}
        aria-describedby={hintId}
        aria-label={`Cell ${letter(index)} header: ${title}`}
        onPointerDown={(e) => p.onGesture(e, 'move')}
        onPointerMove={p.onGestureMove}
        onPointerUp={p.onGestureEnd}
        onPointerCancel={p.onGestureEnd}
        aria-keyshortcuts="Delete"
        onKeyDown={(e) => {
          // Delete on the focused header (not on one of its buttons) removes the cell, as the close button does.
          if (
            e.key === 'Delete' &&
            e.target === e.currentTarget &&
            !e.altKey &&
            !e.ctrlKey &&
            !e.metaKey
          ) {
            e.preventDefault();
            p.onRemove();
            return;
          }
          p.onKey(e);
        }}
      >
        <span className="sp-obs-tile__letter" aria-hidden="true">
          {letter(index)}
        </span>
        <span className="sp-obs-tile__query" title={title} data-role="query">
          {title}
        </span>
        {p.onSave ? (
          <IconButton
            icon="save"
            label={`Save cell ${letter(index)} as a group`}
            size="md"
            disabledReason={noPassages}
            onClick={p.onSave}
            data-testid="save-cell"
          />
        ) : null}
        {p.onCompose ? (
          <IconButton
            icon="compose"
            label={`Open cell ${letter(index)} in Compose`}
            size="md"
            disabledReason={noPassages}
            onClick={p.onCompose}
            data-testid="compose-cell"
          />
        ) : null}
        <IconButton
          icon={box.collapsed ? 'chevron-down' : 'chevron-up'}
          label={box.collapsed ? `Expand cell ${letter(index)}` : `Collapse cell ${letter(index)}`}
          size="md"
          aria-expanded={!box.collapsed}
          onClick={p.onToggleCollapsed}
          data-testid="collapse-cell"
        />
        <IconButton
          icon="copy"
          label="Duplicate with one parameter changed"
          size="md"
          onClick={p.onDuplicate}
        />
        <IconButton
          icon="close"
          label={`Remove cell ${letter(index)} from compare`}
          size="md"
          onClick={p.onRemove}
          data-testid="remove-cell"
        />
        <span id={hintId} className="sp-sr-only">
          Drag to move. Alt with the arrow keys moves this card; Alt and Shift with the arrow keys
          resizes it.
        </span>
      </header>
      {box.collapsed ? null : (
        <>
          <div className="sp-obs-tile__pills">
            <Badge tone="neutral" data-role="database">
              {p.dbTitle}
            </Badge>
            <Badge tone="accent" data-role="model">
              {res?.model ?? ''}
            </Badge>
            <Badge tone="neutral" data-role="count">
              {res ? plural(res.top_n, 'passage') : ''}
              {cfg.kind === 'query' && cfg.per_source ? ' per source' : ''}
            </Badge>
            {cfg.kind === 'query' && cfg.diversify ? (
              <Badge tone="neutral" data-role="spread">
                Spread out
              </Badge>
            ) : null}
            {cfg.kind === 'group' ? <Badge tone="info">Saved group</Badge> : null}
          </div>
          {p.failed ? (
            <div className="sp-obs-ccard__error" role="alert" data-testid="cell-error">
              <p>These passages could not be loaded.</p>
              <Button size="sm" icon="refresh" onClick={p.onRetry}>
                Retry
              </Button>
            </div>
          ) : !res ? (
            <div className="sp-obs-ccard__loading" role="status" aria-label="Loading passages">
              <Skeleton />
            </div>
          ) : (
            <ul
              ref={rowsRef}
              className="sp-obs-tile__rows"
              style={{ ['--crow-lines' as string]: lines }}
            >
              {res.results.slice(0, MAX_ROWS).map((hit) => (
                <CompareRow
                  key={hit.chunk_id}
                  hit={hit}
                  spec={cfg.kind === 'query' ? cfg.spec : null}
                  index={index}
                  lines={lines}
                  selected={hit.chunk_id === p.selectedId}
                  shared={p.showOverlap ? p.shared.get(hit.chunk_id) : undefined}
                  onSelect={() => p.onSelect(hit.chunk_id)}
                  onLike={p.onLike ? (side) => p.onLike?.(res.db_id, hit, side) : undefined}
                />
              ))}
              {res.results.length === 0 ? <li className="t-meta">No passages.</li> : null}
              {res.results.length > MAX_ROWS ? (
                <li className="t-meta">+ {res.results.length - MAX_ROWS} more</li>
              ) : null}
            </ul>
          )}
          <div
            className="sp-obs-ccard__resize"
            data-testid="resize-handle"
            aria-hidden="true"
            onPointerDown={(e) => p.onGesture(e, 'resize')}
            onPointerMove={p.onGestureMove}
            onPointerUp={p.onGestureEnd}
            onPointerCancel={p.onGestureEnd}
          />
        </>
      )}
    </section>
  );
}

function CompareRow({
  hit,
  spec,
  index,
  lines,
  selected,
  shared,
  onSelect,
  onLike,
}: {
  hit: Hit;
  spec: QuerySpec | null;
  index: number;
  lines: number;
  selected: boolean;
  shared?: SharedInfo;
  onSelect(): void;
  onLike?(side: 'like' | 'unlike'): void;
}) {
  const [open, setOpen] = useState(false);
  const page = pageText(hit);
  const textRef = useRef<HTMLSpanElement>(null);
  // The toggle exists only when the passage runs more than one line past the clamp; a shorter overflow is shown whole.
  const long = useTextOverflows(textRef, lines, [hit.text]);
  const others = shared ? shared.cells.filter((c) => c !== index).map(letter) : [];
  return (
    <li
      className={cx(
        'sp-obs-crow',
        selected && 'sp-obs-crow--selected',
        shared && 'sp-obs-crow--shared',
        open && 'sp-obs-crow--open',
        // Not worth a button: the passage runs at most one line past the clamp, so it is shown whole.
        !long && 'sp-obs-crow--whole',
        onLike && 'sp-obs-crow--acts',
      )}
      style={shared ? { ['--shared' as string]: sharedColour(shared.slot) } : undefined}
    >
      <button
        type="button"
        className="sp-obs-crow__main"
        aria-pressed={selected}
        data-chunk-id={hit.chunk_id}
        title={open ? undefined : hit.text}
        onClick={onSelect}
      >
        <span className="sp-obs-crow__meta">
          <span className="sp-obs-crow__title">
            #{hit.rank} {'·'} {hit.source_title}
            {page ? ` · ${page}` : ''}
          </span>
          {shared ? (
            <span className="sp-obs-crow__shared" data-testid="shared-badge">
              also in {others.join(', ')}
            </span>
          ) : null}
        </span>
        <span
          className="sp-obs-crow__score"
          data-testid="crow-score"
          title={
            hit.axis_value !== undefined && hit.axis_value !== null
              ? axisValueTitle(hit.axis_value)
              : undefined
          }
        >
          {scoreFor(hit, spec)}
          {termScoresText(hit, spec) ? ` · ${termScoresText(hit, spec)}` : ''}
        </span>
        <span ref={textRef} className="sp-obs-crow__text">
          {hit.text}
        </span>
      </button>
      {onLike ? (
        <span className="sp-obs-crow__likes" role="group" aria-label="Passage actions">
          <IconButton icon="plus" label="Like" size="sm" onClick={() => onLike('like')} />
          <IconButton icon="minus" label="Not like" size="sm" onClick={() => onLike('unlike')} />
        </span>
      ) : null}
      {long ? (
        <button
          type="button"
          className="sp-obs-crow__more"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? 'Show less' : 'Show more'}
        </button>
      ) : null}
    </li>
  );
}
