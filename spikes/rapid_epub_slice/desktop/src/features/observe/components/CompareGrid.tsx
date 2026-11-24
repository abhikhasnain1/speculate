import { useCallback, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import type { Database, Group } from '../../../api/types';
import { useSources } from '../../../api/queries';
import type { Hit } from '../../../api/types';
import { Button, EmptyState, Sheet, Switch, toast } from '../../../ui';
import { useCompareResult } from '../api';
import { COLS, describeBox, moveTo, resizeTo, rowsUsed, unitsFor, type Box } from '../lib/board';
import {
  MAX_CELLS,
  cellKey,
  computeShared,
  letter,
  payloadOf,
  summarise,
  type CellConfig,
} from '../lib/compare';
import { useElementSize } from '../lib/hooks';
import { friendlyQuery } from '../lib/format';
import { defaultGroupName } from '../lib/names';
import { useSaveAndCompose } from '../lib/useSaveAndCompose';
import { useObserveStore } from '../store';
import { AddPanel } from './AddPanel';
import { CompareCard } from './CompareCard';
import { OverlapMatrix } from './OverlapMatrix';

/** Pixels of one grid row and of the gap between cards; observe.css reads the same two numbers. */
export const ROW_PX = 40;
export const GAP_PX = 10;

interface Gesture {
  uid: number;
  kind: 'move' | 'resize';
  x0: number;
  y0: number;
  start: Box;
  base: Map<number, Box>;
  last: string;
}

/** The Compare board: cells are cards on a snapping grid, never overlapping, with the overlap shown only on request. */
export function CompareGrid({
  databases,
  groups,
  currentDbId,
}: {
  databases: readonly Database[];
  groups: readonly Group[];
  currentDbId?: string;
}) {
  const cells = useObserveStore((s) => s.cells);
  const remove = useObserveStore((s) => s.removeCell);
  const showOverlap = useObserveStore((s) => s.showOverlap);
  const setShowOverlap = useObserveStore((s) => s.setShowOverlap);
  const payloads = useMemo(() => cells.map((c) => payloadOf(c.cfg)), [cells]);
  const result = useCompareResult(payloads);
  const out = cells.length > 0 ? result.data : undefined;
  const aligned = out && out.cells.length === cells.length ? out : undefined;
  const failed = result.isError && !aligned;
  const [selectedId, setSelectedId] = useState('');
  const [panel, setPanel] = useState<{ initial?: CellConfig } | null>(null);
  const [table, setTable] = useState(false);
  const [announce, setAnnounce] = useState('');
  const [draft, setDraft] = useState<Map<number, Box> | null>(null);
  const [dragUid, setDragUid] = useState<number | null>(null);
  const draftRef = useRef<Map<number, Box> | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const size = useElementSize(boardRef, { w: 1100, h: 600 });

  const sources = useSources();
  const titles = useMemo(() => {
    const t: Record<string, string> = {};
    for (const s of sources.data ?? []) t[s.id] = s.title;
    return t;
  }, [sources.data]);
  const addExample = useObserveStore((s) => s.addExample);
  const like = (dbId: string, hit: Hit, side: 'like' | 'unlike') => {
    const why = addExample(dbId, side, {
      id: hit.chunk_id,
      text: hit.text,
      source_title: hit.source_title,
    });
    toast(
      why
        ? { title: why, tone: 'warning' }
        : {
            title: `Added to your ${side === 'like' ? 'Like' : 'Not like'} list. Open Explore and choose Like these to run it.`,
            tone: 'success',
          },
    );
  };

  const sac = useSaveAndCompose();
  /** What the save dialog needs for one query card; a saved-group card is already a group. */
  const saveTarget = (c: (typeof cells)[number], i: number) => {
    const cfg = c.cfg;
    const res = aligned?.cells[i];
    if (cfg.kind !== 'query' || !res) return null;
    return {
      ctx: {
        dbId: cfg.db_id,
        spec: cfg.spec,
        topN: cfg.top_n,
        perSource: cfg.per_source,
        diversify: cfg.diversify,
        hits: res.results,
        excluded: new Set<string>(),
        defaultName: friendlyQuery(defaultGroupName(cfg.spec, null, titles)),
        titles,
      },
      target: { key: String(c.uid), sig: cellKey(cfg) },
    };
  };

  const shared = useMemo(() => (aligned ? computeShared(aligned.cells) : new Map()), [aligned]);
  const summary = useMemo(() => summarise(aligned), [aligned]);
  const full = cells.length >= MAX_CELLS;
  const dbTitle = (id: string) => databases.find((d) => d.id === id)?.title ?? id;

  const boxes = useMemo(() => new Map(cells.map((c) => [c.uid, c.box])), [cells]);
  const shown = draft ?? boxes;
  const unitX = (size.w + GAP_PX) / COLS;
  const unitY = ROW_PX + GAP_PX;
  const rows = rowsUsed(shown.values());

  // ---- pointer: drag by the header, resize from the corner
  const begin = useCallback(
    (e: PointerEvent<HTMLElement>, uid: number, kind: 'move' | 'resize') => {
      if (e.button !== 0) return;
      if (kind === 'move' && (e.target as HTMLElement).closest('button')) return;
      const base = new Map(useObserveStore.getState().cells.map((c) => [c.uid, c.box]));
      const start = base.get(uid);
      if (!start) return;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      gesture.current = { uid, kind, x0: e.clientX, y0: e.clientY, start, base, last: '' };
      setDragUid(uid);
    },
    [],
  );
  const track = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      const g = gesture.current;
      if (!g) return;
      const dx = unitsFor(e.clientX - g.x0, unitX);
      const dy = unitsFor(e.clientY - g.y0, unitY);
      const key = `${dx},${dy}`;
      if (key === g.last) return;
      g.last = key;
      const next =
        g.kind === 'move'
          ? moveTo(g.base, g.uid, g.start.x + dx, g.start.y + dy)
          : resizeTo(g.base, g.uid, g.start.w + dx, g.start.h + dy);
      draftRef.current = next;
      setDraft(next);
    },
    [unitX, unitY],
  );
  const end = useCallback((e: PointerEvent<HTMLElement>) => {
    const g = gesture.current;
    if (!g) return;
    gesture.current = null;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    const next = draftRef.current;
    draftRef.current = null;
    setDraft(null);
    setDragUid(null);
    if (next) useObserveStore.getState().setBoxes(next);
  }, []);

  // ---- keyboard: Alt+arrows move, Alt+Shift+arrows resize
  const keys = (uid: number, index: number) => (e: KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget || !e.altKey || !e.key.startsWith('Arrow')) return;
    e.preventDefault();
    const store = useObserveStore.getState();
    const box = store.cells.find((c) => c.uid === uid)?.box;
    if (!box) return;
    const dx = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    const dy = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (e.shiftKey) store.resizeCell(uid, box.w + dx, box.h + dy);
    else store.moveCell(uid, box.x + dx, box.y + dy);
    const now = useObserveStore.getState().cells.find((c) => c.uid === uid)?.box;
    if (now)
      setAnnounce(
        `Cell ${letter(index)} ${e.shiftKey ? 'resized' : 'moved'}: ${describeBox(now)}.${
          now.x === box.x && now.y === box.y && now.w === box.w && now.h === box.h
            ? ' It cannot go further.'
            : ''
        }`,
      );
  };

  return (
    <div className="sp-obs-compare" data-testid="compare">
      <div className="sp-obs-compare__bar" role="toolbar" aria-label="Compare">
        <span className="t-meta" data-testid="cell-count">
          {cells.length} of {MAX_CELLS} cells
        </span>
        <Button
          size="sm"
          icon="plus"
          variant="secondary"
          onClick={() => setPanel({})}
          disabledReason={
            full
              ? `The board is full (${MAX_CELLS} of ${MAX_CELLS}). Remove a cell to add another.`
              : undefined
          }
        >
          Add{'…'}
        </Button>
        <Switch label="Show overlap" checked={showOverlap} onCheckedChange={setShowOverlap} />
        {showOverlap ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setTable(true)}
            disabledReason={cells.length < 2 ? 'Add a second cell to compare overlap' : undefined}
          >
            Overlap table
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          icon="layers"
          onClick={() => useObserveStore.getState().tidyCells()}
          disabledReason={cells.length < 2 ? 'Nothing to arrange yet' : undefined}
        >
          Tidy up
        </Button>
      </div>
      <p className="sp-sr-only" role="status" aria-live="polite" data-testid="board-announce">
        {announce}
      </p>
      <div className="sp-obs-compare__main" ref={boardRef}>
        {cells.length === 0 ? (
          <EmptyState
            illustration="tray"
            title="Nothing to compare yet."
            description="Pin a query from the explorer, or add the current results, saved groups or a new query here. Up to nine cards sit on the board, and you can drag, resize and collapse them."
            actions={
              <Button variant="primary" icon="plus" onClick={() => setPanel({})}>
                Add to compare{'…'}
              </Button>
            }
          />
        ) : (
          <div
            className="sp-obs-board"
            data-testid="board"
            style={{
              ['--cols' as string]: COLS,
              ['--row' as string]: `${ROW_PX}px`,
              ['--gap' as string]: `${GAP_PX}px`,
              ['--rows' as string]: rows,
            }}
          >
            {cells.map((c, i) => (
              <CompareCard
                key={c.uid}
                index={i}
                cfg={c.cfg}
                box={shown.get(c.uid) ?? c.box}
                dbTitle={dbTitle(
                  aligned?.cells[i]?.db_id ?? (c.cfg.kind === 'query' ? c.cfg.db_id : ''),
                )}
                result={aligned?.cells[i]}
                failed={failed}
                dragging={dragUid === c.uid}
                showOverlap={showOverlap}
                shared={shared}
                selectedId={selectedId}
                titles={titles}
                onLike={like}
                onSelect={(id) => setSelectedId((s) => (s === id ? '' : id))}
                onRetry={() => void result.refetch()}
                onSave={
                  c.cfg.kind === 'query'
                    ? () => {
                        const t = saveTarget(c, i);
                        if (t) sac.save(t.ctx, t.target);
                      }
                    : undefined
                }
                onCompose={() => {
                  if (c.cfg.kind === 'group') return sac.composeGroup(c.cfg.group_id);
                  const t = saveTarget(c, i);
                  if (t) sac.compose(t.ctx, t.target);
                }}
                onDuplicate={() => setPanel({ initial: c.cfg })}
                onRemove={() => remove(c.uid)}
                onToggleCollapsed={() =>
                  useObserveStore.getState().collapseCell(c.uid, !c.box.collapsed)
                }
                onGesture={(e, kind) => begin(e, c.uid, kind)}
                onGestureMove={track}
                onGestureEnd={end}
                onKey={keys(c.uid, i)}
              />
            ))}
          </div>
        )}
      </div>
      <Sheet
        open={table}
        onOpenChange={setTable}
        modal={false}
        width={460}
        title="Overlap between cells"
        className="sp-obs-overlap-sheet"
      >
        <OverlapMatrix out={aligned} summary={summary} sharedCount={shared.size} />
      </Sheet>
      {sac.dialog}
      <AddPanel
        open={panel !== null}
        onOpenChange={(o) => !o && setPanel(null)}
        databases={databases}
        groups={groups}
        currentDbId={currentDbId}
        initial={panel?.initial}
      />
    </div>
  );
}
