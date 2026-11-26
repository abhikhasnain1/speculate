// The pages strip: thumbnails drawn by the page renderer (no engine round trip), drag to reorder, insert, duplicate,
// delete and apply a layout. Empty pages show a dashed "Empty" placeholder.
import { layoutName } from '../layouts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ContextMenu, Popover, toastUndo } from '../../../ui';
import type { MenuAction } from '../../../ui';
import { finishedSize, isEmptyPage } from '../model';
import { useCatalogue, useLayouts } from '../api';
import { makeEnv } from '../render/env';
import { PageView, ThumbGrain, ThumbGrainDefs } from '../render/PageView';
import { PagesContext } from '../render/linked';
import { useDoc, useView } from '../store';
import { act } from './actions';
import { withCoverRule } from './coverRule';
import { requestLayout } from './LayoutConfirm';
import { LIcon, TBtn } from './ui';

const THUMB_H = 84;

/** Grain on thumbnails follows the canvas: only in the Riso preview, and only when the grain slider is above zero. */
function useThumbGrain(): number {
  const riso = useDoc((s) => s.zine?.riso.enabled ?? false);
  const preview = useView((s) => s.previewMode);
  const grain = useView((s) => s.riso.grain);
  return riso && preview === 'riso' ? grain : 0;
}

function Thumb({ index, grain }: { index: number; grain: number }) {
  const zine = useDoc((s) => s.zine)!;
  const page = useDoc((s) => s.pages[index]);
  const pages = useDoc((s) => s.pages);
  const size = finishedSize(zine);
  const cat = useCatalogue();
  const env = useMemo(
    () =>
      makeEnv({
        zineId: zine.id,
        pageW: size.w,
        pageH: size.h,
        riso: zine.riso,
        cat,
        mode: 'thumb',
      }),
    [zine.id, size.w, size.h, zine.riso, cat],
  );
  if (!page) return null;
  const k = THUMB_H / (size.h * (96 / 25.4));
  const empty = isEmptyPage(page);
  return (
    <div className="thumb" style={{ width: size.w * (96 / 25.4) * k, height: THUMB_H }}>
      <div className="thumb__scale" style={{ transform: `scale(${k})` }}>
        <PagesContext.Provider value={pages}>
          <PageView page={page} env={env} />
        </PagesContext.Provider>
      </div>
      {grain > 0 ? <ThumbGrain amount={grain} /> : null}
      {empty ? <span className="thumb__empty">Empty</span> : null}
    </div>
  );
}

export function LayoutPicker({ onDone }: { onDone?: () => void }) {
  const zine = useDoc((s) => s.zine)!;
  const size = finishedSize(zine);
  const layouts = useLayouts(size.w, size.h);
  return (
    <div className="studio-layouts" data-no-select="" role="menu" aria-label="Page layouts">
      {(layouts.data ?? []).map((l) => (
        <button
          key={l.id}
          type="button"
          role="menuitem"
          className="studio-layout"
          title={l.description}
          onClick={() => {
            const frames = l.frames.map((f) => {
              if (f.type === 'text' && f.name === 'Title' && zine.title) {
                return {
                  ...f,
                  delta: {
                    text: zine.title,
                    runs: [{ start: 0, end: zine.title.length, bold: true }],
                  },
                };
              }
              return f;
            });
            // The cover's decorative rule line (not carried over by the engine's migration).
            const withRule = l.id === 'cover' ? withCoverRule(frames, zine) : frames;
            requestLayout(withRule, l.id);
            onDone?.();
          }}
        >
          <svg viewBox="0 0 100 140" width="34" height="48" aria-hidden="true">
            <rect
              x="1"
              y="1"
              width="98"
              height="138"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            />
            {l.frames.map((f, i) => (
              <rect
                key={i}
                x={f.box.x * 100}
                y={f.box.y * 140}
                width={f.box.w * 100}
                height={f.box.h * 140}
                fill={f.type === 'image' ? 'currentColor' : 'none'}
                fillOpacity={0.25}
                stroke="currentColor"
                strokeWidth="2"
                strokeDasharray={f.type === 'text' ? '0' : '5 3'}
              />
            ))}
          </svg>
          <span>{layoutName(l.id)}</span>
        </button>
      ))}
    </div>
  );
}

export function PagesStrip() {
  const zine = useDoc((s) => s.zine)!;
  const count = useDoc((s) => s.pages.length);
  const pageIndex = useDoc((s) => s.pageIndex);
  const emptyKey = useDoc((s) => s.pages.map((p) => (isEmptyPage(p) ? 1 : 0)).join(''));
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [layoutOpen, setLayoutOpen] = useState(false);
  const grain = useThumbGrain();
  const reader = zine.format === 'reader';
  const items = Array.from({ length: count }, (_, i) => i);
  const menu = (i: number): MenuAction[] =>
    [
      { id: 'layout', label: 'Apply a layout' },
      {
        id: 'left',
        label: 'Move page earlier',
        disabledReason: i > 0 ? undefined : 'This is the first page.',
      },
      {
        id: 'right',
        label: 'Move page later',
        disabledReason: i < count - 1 ? undefined : 'This is the last page.',
      },
      {
        id: 'dup',
        label: 'Duplicate page',
        disabledReason: reader ? undefined : 'This zine has a fixed number of pages.',
      },
      {
        id: 'insert',
        label: 'Add blank page after',
        disabledReason: reader ? undefined : 'This zine has a fixed number of pages.',
      },
      {
        id: 'delete',
        label: 'Delete page',
        danger: true,
        disabledReason: reader && count > 1 ? undefined : 'This zine has a fixed number of pages.',
      },
    ].map((a) => ({ ...a, label: a.label + (i < 0 ? '' : '') }));
  /** Delete without asking, but say so, with an Undo that puts this very page back where it was. */
  const remove = (i: number) => {
    const gone = act.deletePage(i);
    if (gone) toastUndo(`Page ${i + 1} deleted.`, () => act.restorePage(gone, i));
  };
  const run = (i: number, id: string) => {
    useDoc.getState().setPage(i);
    if (id === 'layout') setLayoutOpen(true);
    if (id === 'dup') act.duplicatePage(i);
    if (id === 'insert') act.addPage(i + 1);
    if (id === 'delete') remove(i);
    if (id === 'left') act.movePage(i, i - 1);
    if (id === 'right') act.movePage(i, i + 1);
  };
  const listRef = useRef<HTMLOListElement>(null);
  const refocus = useRef<number | null>(null);
  useEffect(() => {
    const i = refocus.current;
    if (i === null) return;
    refocus.current = null;
    listRef.current?.querySelectorAll<HTMLElement>('.studio-strip__btn')[i]?.focus();
  }, [pageIndex, count, emptyKey]);
  /** Arrow keys walk the pages and open each one; Alt+Arrow moves the page; Delete removes it. */
  const onPageKey = (e: React.KeyboardEvent<HTMLElement>, i: number) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const to = i + (e.key === 'ArrowRight' ? 1 : -1);
      if (to < 0 || to >= count) return;
      refocus.current = to;
      if (e.altKey) act.movePage(i, to);
      else {
        useDoc.getState().setPage(to);
        listRef.current?.querySelectorAll<HTMLElement>('.studio-strip__btn')[to]?.focus();
      }
    } else if (
      (e.key === 'Delete' || e.key === 'Backspace') &&
      reader &&
      count > 1 &&
      e.target === e.currentTarget &&
      // A page goes only when the page is plainly the thing selected: with frames selected, Delete belongs to them.
      useDoc.getState().selection.length === 0
    ) {
      e.preventDefault();
      refocus.current = Math.max(0, i - 1);
      remove(i);
    }
  };
  return (
    <div className="studio-strip" data-testid="pages-strip" data-empty={emptyKey} data-no-select="">
      {grain > 0 ? <ThumbGrainDefs /> : null}
      <ol aria-label="Pages" ref={listRef}>
        {items.map((i) => (
          <li
            key={i}
            className={`studio-strip__item ${i === pageIndex ? 'is-on' : ''} ${over === i ? 'is-over' : ''}`}
            draggable
            onDragStart={() => setDrag(i)}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(i);
            }}
            onDragEnd={() => {
              setDrag(null);
              setOver(null);
            }}
            onDrop={() => {
              if (drag !== null) act.movePage(drag, i);
              setDrag(null);
              setOver(null);
            }}
          >
            <ContextMenu actions={menu(i)} onAction={(id) => run(i, id)}>
              <button
                type="button"
                className="studio-strip__btn"
                aria-current={i === pageIndex}
                aria-keyshortcuts="ArrowLeft ArrowRight Alt+ArrowLeft Alt+ArrowRight Delete"
                onKeyDown={(e) => onPageKey(e, i)}
                onClick={() => useDoc.getState().setPage(i)}
              >
                <span aria-hidden="true">
                  <Thumb index={i} grain={grain} />
                </span>
                <span className="studio-strip__n">
                  <span className="studio-visually-hidden">Page </span>
                  {i + 1}
                </span>
              </button>
            </ContextMenu>
          </li>
        ))}
      </ol>
      <div className="studio-strip__actions">
        <Popover
          open={layoutOpen}
          onOpenChange={setLayoutOpen}
          side="top"
          label="Page layouts"
          trigger={<TBtn label="Use a layout" local="spread" text="Layout" />}
        >
          <LayoutPicker onDone={() => setLayoutOpen(false)} />
        </Popover>
        <TBtn
          label="Add page"
          local="plus"
          disabledReason={
            reader
              ? undefined
              : `A ${count}-page zine has a fixed number of pages. Use a layout to change a page.`
          }
          onClick={() => act.addPage()}
        />
        <TBtn
          label="Duplicate page"
          local="copy"
          disabledReason={reader ? undefined : 'This zine has a fixed number of pages.'}
          onClick={() => act.duplicatePage(pageIndex)}
        />
        <TBtn
          label="Delete page"
          local="trash"
          disabledReason={
            !reader
              ? 'This zine has a fixed number of pages.'
              : count <= 1
                ? 'A zine keeps at least one page.'
                : undefined
          }
          onClick={() => remove(pageIndex)}
        />
      </div>
      <LIconPreload />
    </div>
  );
}
function LIconPreload() {
  return (
    <span hidden>
      <LIcon name="plus" size={1} />
    </span>
  );
}
