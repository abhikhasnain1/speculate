// Filling picture frames: a "Choose picture…" button in every empty picture frame, a busy note on frames and pages while
// a picture uploads, and the target highlight while image files are dragged over the page. Everything here sits above
// the canvas (outside the zoomed page), so it stays the same size at any zoom and Moveable's drag area cannot hide it.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent as RPointerEvent } from 'react';
import { Button, Icon } from '../../../ui';
import { lastDragPoint } from '../../../shell/events';
import { useDoc, useView } from '../store';
import { useAddPictures, useUploads } from './images';
import type { PictureTarget } from './images';

interface Slot {
  key: string;
  frameId: string;
  pageId: string;
  locked: boolean;
  rect: { left: number; top: number; width: number; height: number };
}

/** The picture frame and page under a point, as the target for dropped or chosen pictures. */
export function pictureTargetAt(x: number, y: number): PictureTarget | undefined {
  const under = document.elementsFromPoint(x, y);
  const pageEl = under
    .map((e) => e.closest<HTMLElement>('.studio-page'))
    .find((e): e is HTMLElement => !!e);
  if (!pageEl) return undefined;
  const s = useDoc.getState();
  const page = s.pages[Number(pageEl.dataset.pageIndex)];
  if (!page) return undefined;
  const r = pageEl.getBoundingClientRect();
  const at = {
    x: Math.min(1, Math.max(0, (x - r.left) / r.width)),
    y: Math.min(1, Math.max(0, (y - r.top) / r.height)),
  };
  // The topmost frame under the pointer decides: a picture frame is filled, anything else just gets a new picture.
  const top = under
    .map((e) => e.closest<HTMLElement>('[data-frame-id]'))
    .find((e): e is HTMLElement => !!e && pageEl.contains(e));
  const frame = top ? page.frames.find((f) => f.id === top.dataset.frameId) : undefined;
  if (frame && frame.type === 'image' && !frame.locked)
    return { pageId: page.id, frameId: frame.id, at };
  return { pageId: page.id, at };
}

export function PictureOverlays({
  deskRef,
  spread,
}: {
  deskRef: React.RefObject<HTMLElement | null>;
  /** The page indexes showing side by side. */
  spread: readonly number[];
}) {
  const pages = useDoc((s) => s.pages);
  const zoom = useView((s) => s.zoom);
  const pan = useView((s) => s.pan);
  const previewMode = useView((s) => s.previewMode);
  const rulers = useView((s) => s.rulers);
  const busyFrames = useUploads((s) => s.frames);
  const busyPages = useUploads((s) => s.pages);
  const addPictures = useAddPictures();
  // The desk's ref is attached after this component's first layout effect: measure again once it is.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [chips, setChips] = useState<{ pageId: string; left: number; top: number }[]>([]);
  const [hint, setHint] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
    kind: 'frame' | 'page';
  } | null>(null);

  useLayoutEffect(() => {
    const desk = deskRef.current;
    if (!desk || previewMode !== 'none') {
      setSlots([]);
      setChips([]);
      return;
    }
    const d = desk.getBoundingClientRect();
    const next: Slot[] = [];
    const nextChips: { pageId: string; left: number; top: number }[] = [];
    for (const pi of spread) {
      const page = pages[pi];
      const pageEl = desk.querySelector<HTMLElement>(`.studio-page[data-page-index="${pi}"]`);
      if (!page || !pageEl) continue;
      const pr = pageEl.getBoundingClientRect();
      if (busyPages[page.id])
        nextChips.push({
          pageId: page.id,
          left: pr.left - d.left + pr.width / 2,
          top: pr.top - d.top + 12,
        });
      for (const f of page.frames) {
        if (f.type !== 'image' || f.hidden) continue;
        const busy = !!busyFrames[f.id];
        if (f.asset_id && !busy) continue;
        const el = pageEl.querySelector<HTMLElement>(`[data-frame-id="${CSS.escape(f.id)}"]`);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        next.push({
          key: `${page.id}:${f.id}`,
          frameId: f.id,
          pageId: page.id,
          locked: f.locked,
          rect: { left: r.left - d.left, top: r.top - d.top, width: r.width, height: r.height },
        });
      }
    }
    setSlots(next);
    setChips(nextChips);
  }, [
    deskRef,
    pages,
    spread,
    zoom,
    pan.x,
    pan.y,
    previewMode,
    rulers,
    busyFrames,
    busyPages,
    mounted,
  ]);

  // While image files are dragged over the canvas, outline what a drop would fill.
  const lastKey = useRef('');
  useLayoutEffect(() => {
    const desk = deskRef.current;
    if (!desk) return;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const clear = () => {
      lastKey.current = '';
      setHint(null);
    };
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      const t = pictureTargetAt(e.clientX, e.clientY);
      if (!t) return clear();
      const d = desk.getBoundingClientRect();
      const sel = t.frameId
        ? `.studio-page [data-frame-id="${CSS.escape(t.frameId)}"]`
        : `.studio-page[data-page-index="${pages.findIndex((p) => p.id === t.pageId)}"]`;
      const el = desk.querySelector<HTMLElement>(sel);
      if (!el) return clear();
      const r = el.getBoundingClientRect();
      const key = `${t.frameId ?? ''}|${t.pageId}`;
      if (key === lastKey.current) return;
      lastKey.current = key;
      setHint({
        left: r.left - d.left,
        top: r.top - d.top,
        width: r.width,
        height: r.height,
        kind: t.frameId ? 'frame' : 'page',
      });
    };
    window.addEventListener('dragover', over, true);
    window.addEventListener('drop', clear, true);
    window.addEventListener('dragend', clear, true);
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) clear();
    };
    window.addEventListener('dragleave', leave);
    return () => {
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over, true);
      window.removeEventListener('drop', clear, true);
      window.removeEventListener('dragend', clear, true);
    };
  }, [deskRef, pages]);

  const stop = (e: RPointerEvent | React.MouseEvent) => e.stopPropagation();
  return (
    <>
      {hint ? (
        <div
          className={`studio-fill__hint studio-fill__hint--${hint.kind}`}
          style={{ left: hint.left, top: hint.top, width: hint.width, height: hint.height }}
          aria-hidden="true"
          data-testid="drop-hint"
        />
      ) : null}
      {slots.map((s) => {
        const busy = !!busyFrames[s.frameId];
        const compact = s.rect.width < 110 || s.rect.height < 44;
        return (
          <div
            key={s.key}
            className="studio-fill"
            style={s.rect}
            data-no-select=""
            data-testid="picture-fill"
          >
            {busy ? (
              <span className="studio-fill__busy" role="status" data-testid="picture-busy">
                <span className="studio-fill__spin" aria-hidden="true" />
                {compact ? null : 'Adding picture…'}
              </span>
            ) : (
              <Button
                size="sm"
                variant="secondary"
                className="studio-fill__btn"
                aria-label={compact ? 'Choose picture' : undefined}
                disabledReason={s.locked ? 'Unlock this frame to add a picture.' : undefined}
                onPointerDown={stop}
                onDoubleClick={stop}
                onClick={(e) => {
                  e.stopPropagation();
                  useDoc.getState().select(
                    [s.frameId],
                    useDoc.getState().pages.findIndex((p) => p.id === s.pageId),
                  );
                  void addPictures(undefined, { frameId: s.frameId, pageId: s.pageId });
                }}
              >
                {compact ? <Icon name="image-add" size={16} /> : 'Choose picture…'}
              </Button>
            )}
          </div>
        );
      })}
      {chips.map((c) => (
        <span
          key={c.pageId}
          className="studio-fill__chip studio-float"
          style={{ left: c.left, top: c.top }}
          role="status"
          data-testid="page-upload-busy"
        >
          <span className="studio-fill__spin" aria-hidden="true" />
          Adding picture…
        </span>
      ))}
    </>
  );
}

/** Where the picture files that were just dropped on the window landed: the frame or page under the pointer. */
export function dropTargetNow(): PictureTarget | undefined {
  const p = lastDragPoint();
  return p ? pictureTargetAt(p.x, p.y) : undefined;
}
