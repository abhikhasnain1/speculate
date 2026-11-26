// The studio canvas: a spread on a desk with zoom and pan, rulers, guides, overlays, selection (Selecto), transform
// (Moveable) and our own magnetic snapping. During a gesture only the DOM is touched (no React state, no engine
// calls); one command is committed when the gesture ends.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as RPointerEvent } from 'react';
import Moveable from 'react-moveable';
import Selecto from 'selecto';
import { ContextMenu, isMenuShortcut, openContextMenuAt } from '../../../ui';
import type { Box, Frame, Page } from '../model';
import { boxFromMm, boxToMm, finishedSize } from '../model';
import { RenderEnvContext, makeEnv } from '../render/env';
import type { RenderEnv } from '../render/env';
import { InkLayerFilters, PageView, RisoPagePreview } from '../render/PageView';
import { InkFilters } from '../compose-effects';
import { catalogueMap, misregistration } from '../riso';
import { expandGroups, unionMm } from '../ops';
import { slotOf, spreadFor } from '../spread';
import { PagesContext } from '../render/linked';
import { finishTurn, initialTurn, jumpTo, leadOf, requestSpread, turnDuration } from '../pageTurn';
import type { TurnState } from '../pageTurn';
import { snapMove, snapResize } from '../snap';
import type { Rect, SnapContext } from '../snap';
import { useRisoInks } from '../api';
import { useDoc, useFits, useView } from '../store';
import { act, commitGeometry } from './actions';
import type { Geometry } from './actions';
import { CropMode } from './CropMode';
import { PX_PER_MM, PageOverlays, Ruler, houseMargins, useSnapUi } from './overlays';
import { useAddPictures } from './images';
import { PictureOverlays } from './PictureFill';
import { TextEditor } from './TextEditor';
import { useQuickMenu } from './quickMenu';
import { PageLeaf } from './PageLeaf';
import { SpreadNav } from './SpreadNav';
import { useLinkFocus } from './linkFocus';
import './stage.css';

const SNAP_PX = 6;
const PAD = 72;
/** Room left and right of a two-page spread for the previous/next arrows (the left one clears the tool palette). */
const NAV_PAD = 116;
export { spreadFor };

function reducedMotion(): boolean {
  if (typeof document !== 'undefined' && document.documentElement.dataset.motion === 'reduced')
    return true;
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function useSize(ref: React.RefObject<HTMLElement | null>) {
  const [s, set] = useState({ w: 800, h: 600 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const m = () => set({ w: el.clientWidth || 800, h: el.clientHeight || 600 });
    m();
    const ro = new ResizeObserver(m);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return s;
}

interface Gesture {
  kind: 'drag' | 'resize' | 'rotate';
  ids: string[];
  els: HTMLElement[];
  pageIndex: number;
  start: Map<string, Frame>;
  startX: number;
  startY: number;
  ctx: SnapContext;
  final: Map<string, Geometry>;
  moved: boolean;
  /** Alt is held (it is read live): the frames stay and what is dragged is a copy. */
  copy?: boolean;
  /** The pictures left at the original place while a copy is dragged (DOM only; gone when the gesture ends). */
  ghosts: HTMLElement[];
  /** The page of the spread the frames would be dropped on: it follows the middle of what is dragged. */
  to: number;
  /** The other page of the spread, when there is one, and which side of this page it is on. */
  partner?: { index: number; side: -1 | 1 };
  dir?: [number, number];
  centre?: { x: number; y: number };
  startAngle?: number;
}
interface LiveGuide {
  axis: 'x' | 'y';
  page: number;
  value: number;
}

function elementsFor(
  world: HTMLElement | null,
  pageIndex: number,
  ids: readonly string[],
): HTMLElement[] {
  if (!world) return [];
  const page = world.querySelector(`.studio-page[data-page-index="${pageIndex}"]`);
  if (!page) return [];
  return ids
    .map((id) => page.querySelector<HTMLElement>(`[data-frame-id="${CSS.escape(id)}"]`))
    .filter((e): e is HTMLElement => !!e);
}

type PtrEvent = { clientX: number; clientY: number; inputEvent: MouseEvent; stop: () => void };

export function Canvas() {
  const zine = useDoc((s) => s.zine)!;
  const pages = useDoc((s) => s.pages);
  const pageIndex = useDoc((s) => s.pageIndex);
  const selection = useDoc((s) => s.selection);
  const frozen = useDoc((s) => s.frozen);
  const tool = useView((s) => s.tool);
  const zoom = useView((s) => s.zoom);
  const pan = useView((s) => s.pan);
  const fitted = useView((s) => s.fitted);
  const rulers = useView((s) => s.rulers);
  const overlays = useView((s) => s.overlays);
  const editingId = useView((s) => s.editingId);
  const cropId = useView((s) => s.cropId);
  const previewMode = useView((s) => s.previewMode);
  const risoView = useView((s) => s.riso);
  const reportFit = useFits((s) => s.report);
  const hudSet = useSnapUi((s) => s.set);
  const inks = useRisoInks().data;
  const cat = useMemo(() => catalogueMap(inks?.inks), [inks]);
  const deskRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const moveRef = useRef<Moveable>(null);
  const size = useSize(deskRef);
  const pageMm = useMemo(() => finishedSize(zine), [zine]);
  // The spread on the desk is the one the page turns have got to, which can lag the document's page while turns queue.
  const interactiveBase = previewMode === 'none';
  const [ts, setTs] = useState<TurnState>(() => initialTurn(pageIndex, pages.length));
  const turning = ts.active !== null;
  // While a turn plays, the spread it lands on is already underneath it: the leaf lifts off it, and when it is gone
  // there is nothing left to change.
  const spread = spreadFor(ts.active ? ts.active.to : ts.shown, pages.length);
  const spreadKey = spread.join(',');
  // The open book is always two pages wide (the cover or an odd last page keeps its side of the spine), so turning
  // never changes the zoom or the position of the pages, and the pages sit edge to edge at the spine.
  const spreadWmm = (pages.length > 1 ? 2 : 1) * pageMm.w;
  const [space, setSpace] = useState(false);
  const [shift, setShift] = useState(false);
  const [draft, setDraft] = useState<{ pageIndex: number; box: Rect; tool: string } | null>(null);
  const [live, setLive] = useState<LiveGuide | null>(null);
  const [targets, setTargets] = useState<HTMLElement[]>([]);
  const quick = useQuickMenu();
  useLinkFocus(worldRef);
  const addPictures = useAddPictures();
  // Nothing on the pages can be touched while they turn.
  const interactive = interactiveBase && !turning;
  const risoPreview = previewMode === 'riso' && zine.riso.enabled;

  // ---------------------------------------------------------------------------------------------- page turns
  // The document goes straight to the page it was asked for; here the turns that get the desk there are queued and
  // played one after the other (see pageTurn.ts). Reduce motion, a preview, another zine or another page count: no turn.
  const lead = leadOf(pageIndex, pages.length);
  const seen = useRef({ zineId: zine.id, count: pages.length });
  useLayoutEffect(() => {
    const was = seen.current;
    seen.current = { zineId: zine.id, count: pages.length };
    const still = was.zineId !== zine.id || was.count !== pages.length;
    setTs((s) =>
      still || pages.length < 2 || !interactiveBase || reducedMotion()
        ? jumpTo(s, lead)
        : requestSpread(s, lead),
    );
  }, [lead, zine.id, pages.length, interactiveBase]);
  const endTurn = useCallback(() => setTs((s) => finishTurn(s)), []);
  useLayoutEffect(() => {
    useView.getState().set({ turning });
  }, [turning]);
  useEffect(() => () => useView.getState().set({ turning: false }), []);

  // ---------------------------------------------------------------------------------------------- fit & zoom
  const zoomAt = useCallback((cx: number, cy: number, factor: number) => {
    const v = useView.getState();
    const z = Math.max(0.1, Math.min(8, v.zoom * factor));
    const k = z / v.zoom;
    v.set({
      zoom: z,
      pan: { x: cx - (cx - v.pan.x) * k, y: cy - (cy - v.pan.y) * k },
      fitted: false,
    });
  }, []);
  const fit = useCallback(() => {
    const w = spreadWmm * PX_PER_MM;
    const h = pageMm.h * PX_PER_MM;
    const padL = pages.length > 1 ? NAV_PAD : PAD;
    const padR = padL;
    const z = Math.max(
      0.1,
      Math.min(8, Math.min((size.w - padL - padR) / w, (size.h - PAD * 2) / h)),
    );
    const left = padL + (size.w - padL - padR - w * z) / 2;
    useView.getState().set({ zoom: z, pan: { x: left, y: (size.h - h * z) / 2 }, fitted: true });
  }, [size.w, size.h, spreadWmm, pageMm.h, pages.length]);
  useLayoutEffect(() => {
    if (fitted) fit();
  }, [fitted, fit, spreadKey]);
  useEffect(() => {
    const on100 = () => {
      const w = spreadWmm * PX_PER_MM;
      const h = pageMm.h * PX_PER_MM;
      useView
        .getState()
        .set({ zoom: 1, pan: { x: (size.w - w) / 2, y: (size.h - h) / 2 }, fitted: false });
    };
    const zi = () => zoomAt(size.w / 2, size.h / 2, 1.25);
    const zo = () => zoomAt(size.w / 2, size.h / 2, 0.8);
    window.addEventListener('zine:fit', fit);
    window.addEventListener('zine:zoom100', on100);
    window.addEventListener('zine:zoomin', zi);
    window.addEventListener('zine:zoomout', zo);
    return () => {
      window.removeEventListener('zine:fit', fit);
      window.removeEventListener('zine:zoom100', on100);
      window.removeEventListener('zine:zoomin', zi);
      window.removeEventListener('zine:zoomout', zo);
    };
  }, [fit, zoomAt, size.w, size.h, spreadWmm, pageMm.h]);

  // wheel: ctrl or pinch zooms about the pointer, everything else pans (trackpad scroll)
  useEffect(() => {
    const el = deskRef.current;
    if (!el) return;
    let raf = 0;
    let acc = { x: 0, y: 0, z: 1, cx: 0, cy: 0 };
    const flush = () => {
      raf = 0;
      const a = acc;
      acc = { x: 0, y: 0, z: 1, cx: a.cx, cy: a.cy };
      if (a.z !== 1) zoomAt(a.cx, a.cy, a.z);
      if (a.x || a.y) {
        const v = useView.getState();
        v.set({ pan: { x: v.pan.x - a.x, y: v.pan.y - a.y }, fitted: false });
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        acc.z *= Math.exp(-e.deltaY * 0.01);
        acc.cx = e.clientX - r.left;
        acc.cy = e.clientY - r.top;
      } else {
        acc.x += e.shiftKey ? e.deltaY : e.deltaX;
        acc.y += e.shiftKey ? 0 : e.deltaY;
      }
      if (!raf) raf = requestAnimationFrame(flush);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [zoomAt]);

  // Shift+F10 / the Menu key with a frame selected and nothing else focused: the frame's quick menu, as for a right-click.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (!isMenuShortcut(e) || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && t !== document.body && !deskRef.current?.contains(t)) return;
      const id = useDoc.getState().selection[0];
      const el = id
        ? deskRef.current?.querySelector<HTMLElement>(`[data-frame-id="${CSS.escape(id)}"]`)
        : null;
      if (!el) return;
      e.preventDefault();
      openContextMenuAt(el);
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, []);

  // space = temporary hand, shift = keep proportions
  useEffect(() => {
    const typing = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      return (
        !!el &&
        (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(el.tagName))
      );
    };
    const down = (e: KeyboardEvent) => {
      if (e.key === ' ' && !typing(e.target)) {
        setSpace(true);
        e.preventDefault();
      }
      if (e.key === 'Shift') setShift(true);
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === ' ') setSpace(false);
      if (e.key === 'Shift') setShift(false);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  // Alt is read live while a frame is dragged: pressing it leaves a copy behind and lets go of it again moves the frame.
  // Alt on its own must not wake the window's menu bar either (Windows opens it on a bare Alt press and release).
  useEffect(() => {
    const flip = (e: KeyboardEvent, down: boolean) => {
      if (e.key !== 'Alt') return;
      const g = gesture.current;
      if (!g || g.kind !== 'drag') return;
      e.preventDefault();
      if (!g.moved || g.copy === down) return;
      g.copy = down;
      syncGhosts(g);
    };
    const down = (e: KeyboardEvent) => flip(e, true);
    const up = (e: KeyboardEvent) => flip(e, false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  // --------------------------------------------------------------------------------------------- render env
  // inks and paper being tried in the Riso panel show at once, before anything is converted
  const risoDraft = useView((s) => s.risoDraft);
  const risoShown = useMemo(
    () => (risoDraft && zine.riso.enabled ? { ...zine.riso, ...risoDraft } : zine.riso),
    [zine.riso, risoDraft],
  );
  const env: RenderEnv = useMemo(
    () =>
      makeEnv({
        zineId: zine.id,
        pageW: pageMm.w,
        pageH: pageMm.h,
        riso: risoShown,
        cat,
        mode: 'edit',
        editingId,
        renderEditor: (frame) => <TextEditor key={frame.id} frame={frame} />,
        onFit: reportFit,
        onUpdateRevision: (id, revision) =>
          act.update({ revision } as Partial<Frame>, 'Update to latest version', undefined, [id]),
        onRemoveFrame: (id) => act.removeFrame(id),
      }),
    [zine.id, risoShown, pageMm.w, pageMm.h, cat, editingId, reportFit],
  );

  // ----------------------------------------------------------------------------------------- selection chrome
  const activeFrames = pages[pageIndex]?.frames;
  useLayoutEffect(() => {
    setTargets(elementsFor(worldRef.current, pageIndex, selection));
  }, [selection, pageIndex, activeFrames, spreadKey, previewMode]);
  useEffect(() => {
    moveRef.current?.updateRect();
  }, [zoom, pan.x, pan.y, targets, size.w, size.h]);
  const targetsRef = useRef<HTMLElement[]>([]);
  targetsRef.current = targets;

  // Selecting something else, or nothing, ends text editing: a click outside the frame being edited is enough, no
  // Escape needed (before this, the old frame stayed "in edit" behind the new selection, with no handles).
  useEffect(() => {
    if (editingId && !selection.includes(editingId)) useView.getState().set({ editingId: null });
  }, [editingId, selection]);

  const selFrames = useMemo(
    () => (activeFrames ?? []).filter((f) => selection.includes(f.id)),
    [activeFrames, selection],
  );
  const anyLocked = selFrames.some((f) => f.locked);

  // ------------------------------------------------------------------------------------------------ Selecto
  const selectoRef = useRef<Selecto | null>(null);
  // A very quick click can release the button before the hand-over to Moveable below: never start a drag then.
  const pointerDown = useRef(false);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (e.button === 0) pointerDown.current = true;
    };
    const up = () => {
      pointerDown.current = false;
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
    };
  }, []);
  const stateRef = useRef({ space, tool, interactive, editing: editingId, crop: cropId });
  stateRef.current = { space, tool, interactive, editing: editingId, crop: cropId };
  useEffect(() => {
    const desk = deskRef.current;
    if (!desk) return;
    const selecto = new Selecto({
      container: desk,
      dragContainer: desk,
      selectableTargets: ['.studio-page .zf'],
      hitRate: 0,
      selectByClick: true,
      selectFromInside: false,
      toggleContinueSelect: ['shift'],
      ratio: 0,
      preventDefault: false,
      dragCondition: (e) => {
        const s = stateRef.current;
        const input = e.inputEvent as MouseEvent | undefined;
        const t = input?.target as HTMLElement | undefined;
        if (!s.interactive || s.space || s.tool !== 'select' || s.crop) return false;
        if (input?.button === 1) return false;
        if (
          t?.closest(
            '.ProseMirror, [data-no-select], .studio-float, .moveable-control, .studio-ruler, .ov-guide__hit',
          )
        )
          return false;
        if (s.editing && t?.closest(`[data-frame-id="${CSS.escape(s.editing)}"]`)) return false;
        return true;
      },
    });
    selecto.on('dragStart', (e) => {
      const input = e.inputEvent as MouseEvent;
      const t = input.target as HTMLElement;
      const mv = moveRef.current;
      if (
        mv &&
        (mv.isMoveableElement(t) || targetsRef.current.some((x) => x === t || x.contains(t))) &&
        !input.shiftKey
      )
        e.stop();
    });
    selecto.on('selectEnd', (e) => {
      const els = e.selected as HTMLElement[];
      const pageEl =
        els[0]?.closest<HTMLElement>('.studio-page') ??
        (e.inputEvent?.target as HTMLElement | undefined)?.closest<HTMLElement>('.studio-page') ??
        null;
      const s = useDoc.getState();
      const idx = pageEl ? Number(pageEl.dataset.pageIndex) : s.pageIndex;
      const ids = els
        .filter((x) => x.closest('.studio-page') === pageEl)
        .map((x) => x.dataset.frameId!)
        .filter(Boolean);
      const page = s.pages[idx];
      s.select(page ? expandGroups(page, ids) : ids, idx);
      if (e.isDragStart && els.length && !els.some((x) => x.dataset.locked)) {
        e.inputEvent.preventDefault();
        setTimeout(() => {
          if (pointerDown.current) moveRef.current?.dragStart(e.inputEvent);
        }, 0);
      }
    });
    selectoRef.current = selecto;
    return () => selecto.destroy();
  }, []);
  useEffect(() => {
    selectoRef.current?.setSelectedTargets(targets);
  }, [targets]);

  // -------------------------------------------------------------------------------------- gesture plumbing
  const gesture = useRef<Gesture | null>(null);
  const buildCtx = (
    page: Page,
    exclude: readonly string[],
    partner?: { page: Page; side: -1 | 1 },
  ): SnapContext => ({
    page: { w: pageMm.w, h: pageMm.h },
    margins: houseMargins(pageMm.w),
    guides: {
      x: page.guides.x.map((g) => g * pageMm.w),
      y: page.guides.y.map((g) => g * pageMm.h),
    },
    // The facing page's frames are snap targets too, in this page's coordinates. Its edge at the spine is this page's own.
    others: [
      ...page.frames
        .filter((f) => !f.hidden && !exclude.includes(f.id))
        .map((f) => boxToMm(f.box, pageMm)),
      ...(partner?.page.frames
        .filter((f) => !f.hidden)
        .map((f) => {
          const b = boxToMm(f.box, pageMm);
          return { ...b, x: b.x + partner.side * pageMm.w };
        }) ?? []),
    ],
    threshold: SNAP_PX / (zoom * PX_PER_MM),
  });

  const begin = (
    kind: Gesture['kind'],
    els: HTMLElement[],
    clientX: number,
    clientY: number,
    alt: boolean,
  ): boolean => {
    const s = useDoc.getState();
    const page = s.pages[s.pageIndex];
    if (!page) return false;
    const ids = els.map((e) => e.dataset.frameId!).filter(Boolean);
    const frames = page.frames.filter((f) => ids.includes(f.id));
    if (!frames.length || frames.some((f) => f.locked)) return false;
    const fresh = useDoc.getState().pages[s.pageIndex]!;
    const rects = els.map((e) => e.getBoundingClientRect());
    const r = {
      left: Math.min(...rects.map((x) => x.left)),
      top: Math.min(...rects.map((x) => x.top)),
      width: Math.max(...rects.map((x) => x.right)) - Math.min(...rects.map((x) => x.left)),
      height: Math.max(...rects.map((x) => x.bottom)) - Math.min(...rects.map((x) => x.top)),
    };
    // The other page of the open book, if there is one: left of this page when this one is on the right, and so on.
    const other = pages.length > 1 ? spread.find((i) => i !== s.pageIndex) : undefined;
    const partner =
      other !== undefined && s.pages[other]
        ? { index: other, side: (slotOf(s.pageIndex) === 'right' ? -1 : 1) as -1 | 1 }
        : undefined;
    gesture.current = {
      kind,
      ids,
      els,
      pageIndex: s.pageIndex,
      to: s.pageIndex,
      partner,
      ghosts: [],
      start: new Map(fresh.frames.filter((f) => ids.includes(f.id)).map((f) => [f.id, f] as const)),
      startX: clientX,
      startY: clientY,
      ctx: buildCtx(
        fresh,
        ids,
        kind === 'drag' && partner
          ? { page: s.pages[partner.index]!, side: partner.side }
          : undefined,
      ),
      final: new Map(),
      moved: false,
      copy: alt && kind === 'drag',
      centre: { x: r.left + r.width / 2, y: r.top + r.height / 2 },
    };
    return true;
  };
  const apply = (g: Gesture, id: string, el: HTMLElement, geo: Geometry) => {
    g.final.set(id, geo);
    if (geo.box) {
      el.style.left = `${geo.box.x * 100}%`;
      el.style.top = `${geo.box.y * 100}%`;
      el.style.width = `${geo.box.w * 100}%`;
      el.style.height = `${geo.box.h * 100}%`;
    }
    if (geo.rotation !== undefined)
      el.style.transform = geo.rotation ? `rotate(${geo.rotation}deg)` : '';
  };
  const refresh = () => requestAnimationFrame(() => moveRef.current?.updateRect());
  const finish = (label: string) => {
    const g = gesture.current;
    gesture.current = null;
    useSnapUi.getState().clear();
    if (!g) return;
    const crossing = g.to !== g.pageIndex;
    // Put the page back as it was: the copy ghosts go, the facing page is no longer marked.
    endCrossing(g);
    if (!g.moved || !g.final.size) return;
    if (g.copy) {
      // The frames that were dragged are the originals' elements: they go back where they were, and the copies are made.
      g.els.forEach((el) => {
        const f = g.start.get(el.dataset.frameId ?? '');
        if (!f) return;
        el.style.left = `${f.box.x * 100}%`;
        el.style.top = `${f.box.y * 100}%`;
        el.style.width = `${f.box.w * 100}%`;
        el.style.height = `${f.box.h * 100}%`;
      });
    }
    if (crossing) {
      // From the origin page's coordinates to the page the frames were dropped on: one page width along.
      const dx = g.partner ? -g.partner.side : 0;
      const moved = new Map<string, Geometry>();
      for (const [id, geo] of g.final)
        moved.set(id, geo.box ? { ...geo, box: { ...geo.box, x: geo.box.x + dx } } : geo);
      commitGeometry(moved, label, { copy: g.copy, to: g.to });
      return;
    }
    commitGeometry(g.final, label, g.copy ? { copy: true } : undefined);
  };
  /** Show the frames on top of both pages, with the page they would land on marked. */
  const showCrossing = (g: Gesture) => {
    const world = worldRef.current;
    if (!world || !g.partner) return;
    world.classList.add('is-crossing');
    world
      .querySelector(`.studio-page[data-page-index="${g.pageIndex}"]`)
      ?.classList.add('is-source');
  };
  const markDrop = (g: Gesture) => {
    const world = worldRef.current;
    if (!world) return;
    world
      .querySelectorAll('.studio-page[data-drop]')
      .forEach((n) => n.removeAttribute('data-drop'));
    if (g.to !== g.pageIndex)
      world
        .querySelector(`.studio-page[data-page-index="${g.to}"]`)
        ?.setAttribute('data-drop', 'true');
  };
  const endCrossing = (g: Gesture) => {
    g.ghosts.forEach((n) => n.remove());
    g.ghosts = [];
    const world = worldRef.current;
    world?.classList.remove('is-crossing');
    world?.querySelectorAll('.is-source').forEach((n) => n.classList.remove('is-source'));
    world
      ?.querySelectorAll('.studio-page[data-drop]')
      .forEach((n) => n.removeAttribute('data-drop'));
    deskRef.current?.classList.remove('is-copying');
  };
  /** A copy of every dragged frame stays at its place while the real ones move (Alt held), and goes when Alt is let go. */
  const syncGhosts = (g: Gesture) => {
    deskRef.current?.classList.toggle('is-copying', !!g.copy);
    if (!g.copy) {
      g.ghosts.forEach((n) => n.remove());
      g.ghosts = [];
      return;
    }
    if (g.ghosts.length) return;
    g.ghosts = g.els.map((el) => {
      const f = g.start.get(el.dataset.frameId ?? '')!;
      const ghost = el.cloneNode(true) as HTMLElement;
      ghost.removeAttribute('data-frame-id');
      ghost.setAttribute('data-copy-ghost', '');
      ghost.setAttribute('aria-hidden', 'true');
      ghost.style.pointerEvents = 'none';
      ghost.style.left = `${f.box.x * 100}%`;
      ghost.style.top = `${f.box.y * 100}%`;
      ghost.style.width = `${f.box.w * 100}%`;
      ghost.style.height = `${f.box.h * 100}%`;
      ghost.style.transform = f.rotation ? `rotate(${f.rotation}deg)` : '';
      el.before(ghost);
      return ghost;
    });
  };

  const onDragStart = (e: PtrEvent) => {
    if (!begin('drag', targetsRef.current, e.clientX, e.clientY, !!e.inputEvent?.altKey)) e.stop();
  };
  const onDrag = (e: PtrEvent) => {
    const g = gesture.current;
    if (!g || g.kind !== 'drag') return;
    const dx = (e.clientX - g.startX) / zoom / PX_PER_MM;
    const dy = (e.clientY - g.startY) / zoom / PX_PER_MM;
    if (!g.moved && Math.hypot(dx, dy) * zoom * PX_PER_MM < 2) return;
    if (!g.moved) showCrossing(g);
    g.moved = true;
    g.copy = !!e.inputEvent?.altKey;
    syncGhosts(g);
    const starts = [...g.start.values()].map((f) => boxToMm(f.box, pageMm));
    const x0 = Math.min(...starts.map((b) => b.x));
    const y0 = Math.min(...starts.map((b) => b.y));
    const x1 = Math.max(...starts.map((b) => b.x + b.w));
    const y1 = Math.max(...starts.map((b) => b.y + b.h));
    let rect: Rect = { x: x0 + dx, y: y0 + dy, w: x1 - x0, h: y1 - y0 };
    if (e.inputEvent?.ctrlKey) hudSet({ pageIndex: g.pageIndex, lines: [], gaps: [], sizes: [] });
    else {
      const r = snapMove(rect, g.ctx);
      rect = r.rect;
      hudSet({ pageIndex: g.pageIndex, lines: r.lines, gaps: r.gaps, sizes: r.sizes });
    }
    g.els.forEach((el) => {
      const id = el.dataset.frameId!;
      const b = boxToMm(g.start.get(id)!.box, pageMm);
      apply(g, id, el, {
        box: boxFromMm({ ...b, x: b.x + rect.x - x0, y: b.y + rect.y - y0 }, pageMm),
      });
    });
    // The frames belong to the page their middle is over: across the spine the facing page takes them.
    if (g.partner) {
      const mid = rect.x + rect.w / 2;
      const over = g.partner.side < 0 ? mid < 0 : mid > pageMm.w;
      const to = over ? g.partner.index : g.pageIndex;
      if (to !== g.to) {
        g.to = to;
        markDrop(g);
      }
    }
    refresh();
  };

  const onResizeStart = (e: PtrEvent & { direction: number[] }) => {
    if (!begin('resize', targetsRef.current, e.clientX, e.clientY, false)) {
      e.stop();
      return;
    }
    gesture.current!.dir = [e.direction[0] ?? 0, e.direction[1] ?? 0];
  };
  const onResize = (e: PtrEvent) => {
    const g = gesture.current;
    if (!g || g.kind !== 'resize' || !g.dir) return;
    const f0 = [...g.start.values()][0]!;
    // Several frames (or a group) resize as one: their bounding box is the thing being dragged.
    const group = g.start.size > 1;
    const b0 = group ? unionMm([...g.start.values()], pageMm) : boxToMm(f0.box, pageMm);
    const rot = group ? 0 : ((f0.rotation || 0) * Math.PI) / 180;
    const ddx = (e.clientX - g.startX) / zoom / PX_PER_MM;
    const ddy = (e.clientY - g.startY) / zoom / PX_PER_MM;
    const lx = ddx * Math.cos(rot) + ddy * Math.sin(rot);
    const ly = -ddx * Math.sin(rot) + ddy * Math.cos(rot);
    const alt = e.inputEvent?.altKey;
    const [dxn, dyn] = g.dir;
    const mult = alt ? 2 : 1;
    let w = Math.max(0.03 * pageMm.w, b0.w + dxn * lx * mult);
    let h = Math.max(0.03 * pageMm.h, b0.h + dyn * ly * mult);
    if (e.inputEvent?.shiftKey) {
      const ratio = b0.w / b0.h;
      if (dxn && dyn) {
        const s = Math.max(w / b0.w, h / b0.h);
        w = b0.w * s;
        h = b0.h * s;
      } else if (dxn) h = w / ratio;
      else w = h * ratio;
    }
    const cx = b0.x + b0.w / 2;
    const cy = b0.y + b0.h / 2;
    let rect: Rect;
    if (alt) rect = { x: cx - w / 2, y: cy - h / 2, w, h };
    else {
      const sx = (dxn * (w - b0.w)) / 2;
      const sy = (dyn * (h - b0.h)) / 2;
      const ncx = cx + sx * Math.cos(rot) - sy * Math.sin(rot);
      const ncy = cy + sx * Math.sin(rot) + sy * Math.cos(rot);
      rect = { x: ncx - w / 2, y: ncy - h / 2, w, h };
    }
    if (!alt && !e.inputEvent?.ctrlKey && !rot && !e.inputEvent?.shiftKey) {
      const r = snapResize(
        rect,
        { left: dxn < 0, right: dxn > 0, top: dyn < 0, bottom: dyn > 0 },
        g.ctx,
        3,
      );
      rect = r.rect;
      hudSet({ pageIndex: g.pageIndex, lines: r.lines, gaps: r.gaps, sizes: r.sizes });
    } else hudSet({ pageIndex: g.pageIndex, lines: [], gaps: [], sizes: [] });
    g.moved = true;
    if (group) {
      // Every frame keeps its place and size relative to the box: scale about the box's corner.
      const sx = rect.w / b0.w;
      const sy = rect.h / b0.h;
      g.els.forEach((el) => {
        const id = el.dataset.frameId!;
        const b = boxToMm(g.start.get(id)!.box, pageMm);
        apply(g, id, el, {
          box: boxFromMm(
            {
              x: rect.x + (b.x - b0.x) * sx,
              y: rect.y + (b.y - b0.y) * sy,
              w: b.w * sx,
              h: b.h * sy,
            },
            pageMm,
          ),
        });
      });
    } else apply(g, f0.id, g.els[0]!, { box: boxFromMm(rect, pageMm) });
    refresh();
  };

  const onRotateStart = (e: PtrEvent) => {
    if (!begin('rotate', targetsRef.current, e.clientX, e.clientY, false)) {
      e.stop();
      return;
    }
    const g = gesture.current!;
    g.startAngle = (Math.atan2(e.clientY - g.centre!.y, e.clientX - g.centre!.x) * 180) / Math.PI;
  };
  const onRotate = (e: PtrEvent) => {
    const g = gesture.current;
    if (!g || g.kind !== 'rotate') return;
    const f0 = [...g.start.values()][0]!;
    const a = (Math.atan2(e.clientY - g.centre!.y, e.clientX - g.centre!.x) * 180) / Math.PI;
    const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
    if (g.start.size > 1) {
      // Several frames turn together about the middle of their bounding box: each moves round it and turns with it.
      let delta = a - g.startAngle!;
      if (e.inputEvent?.shiftKey) delta = Math.round(delta / 15) * 15;
      const u = unionMm([...g.start.values()], pageMm);
      const c0 = { x: u.x + u.w / 2, y: u.y + u.h / 2 };
      const rad = (delta * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      g.moved = true;
      g.els.forEach((el) => {
        const id = el.dataset.frameId!;
        const f = g.start.get(id)!;
        const b = boxToMm(f.box, pageMm);
        const vx = b.x + b.w / 2 - c0.x;
        const vy = b.y + b.h / 2 - c0.y;
        const nx = c0.x + vx * cos - vy * sin;
        const ny = c0.y + vx * sin + vy * cos;
        apply(g, id, el, {
          box: boxFromMm({ x: nx - b.w / 2, y: ny - b.h / 2, w: b.w, h: b.h }, pageMm),
          rotation: wrap((f.rotation || 0) + delta),
        });
      });
      refresh();
      return;
    }
    let rot = (f0.rotation || 0) + (a - g.startAngle!);
    if (e.inputEvent?.shiftKey) rot = Math.round(rot / 15) * 15;
    rot = wrap(rot);
    g.moved = true;
    apply(g, f0.id, g.els[0]!, { rotation: rot });
    refresh();
  };

  // ------------------------------------------------------------------------------- pan, guides, drawing tools
  const dragPan = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const guideDrag = useRef<{ axis: 'x' | 'y'; page: number; index: number | null } | null>(null);
  const liveRef = useRef<LiveGuide | null>(null);
  const drawRef = useRef<{
    pageIndex: number;
    sx: number;
    sy: number;
    el: HTMLElement;
    tool: string;
  } | null>(null);
  const draftRef = useRef<typeof draft>(null);
  draftRef.current = draft;

  const pageAt = (e: {
    clientX: number;
    clientY: number;
  }): { index: number; x: number; y: number } | null => {
    const els = worldRef.current?.querySelectorAll<HTMLElement>('.studio-page') ?? [];
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (
        e.clientX >= r.left &&
        e.clientX <= r.right &&
        e.clientY >= r.top &&
        e.clientY <= r.bottom
      )
        return {
          index: Number(el.dataset.pageIndex),
          x: (e.clientX - r.left) / (zoom * PX_PER_MM),
          y: (e.clientY - r.top) / (zoom * PX_PER_MM),
        };
    }
    return null;
  };

  // Where a plain press on the selection began: a release in the same place (a click, not a drag) narrows a selection of
  // several frames to the one clicked, as everywhere else.
  const pressRef = useRef<{ x: number; y: number; shift: boolean } | null>(null);
  const onDeskPointerDown = (e: RPointerEvent) => {
    const t = e.target as HTMLElement;
    // Working on the page takes the keyboard off the page strip: otherwise Delete would still be the strip's "delete this page".
    const held = document.activeElement;
    if (held instanceof HTMLElement && held.closest('.studio-strip')) held.blur();
    pressRef.current =
      e.button === 0
        ? { x: e.clientX, y: e.clientY, shift: e.shiftKey || e.ctrlKey || e.metaKey }
        : null;
    if (t.closest('.studio-float, .studio-fill, .studio-ruler, .moveable-control, .ov-guide__hit'))
      return;
    const st = useView.getState();
    const hit = pageAt(e);
    if (hit && hit.index !== useDoc.getState().pageIndex) useDoc.getState().select([], hit.index);
    if (e.button === 1 || space || st.tool === 'hand') {
      e.preventDefault();
      dragPan.current = { x: e.clientX, y: e.clientY, px: st.pan.x, py: st.pan.y };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    if (st.tool !== 'select' && e.button === 0 && hit && interactive) {
      const el = worldRef.current!.querySelector<HTMLElement>(
        `.studio-page[data-page-index="${hit.index}"]`,
      )!;
      drawRef.current = { pageIndex: hit.index, sx: hit.x, sy: hit.y, el, tool: st.tool };
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraft({ pageIndex: hit.index, box: { x: hit.x, y: hit.y, w: 0, h: 0 }, tool: st.tool });
    }
  };
  const onDeskPointerMove = (e: RPointerEvent) => {
    if (dragPan.current) {
      const p = dragPan.current;
      useView
        .getState()
        .set({ pan: { x: p.px + e.clientX - p.x, y: p.py + e.clientY - p.y }, fitted: false });
      return;
    }
    const gd = guideDrag.current;
    if (gd) {
      const hit = pageAt(e);
      const idx = hit?.index ?? gd.page;
      const el = worldRef.current?.querySelector<HTMLElement>(
        `.studio-page[data-page-index="${idx}"]`,
      );
      if (el) {
        const r = el.getBoundingClientRect();
        const v =
          gd.axis === 'x'
            ? (e.clientX - r.left) / (zoom * PX_PER_MM) / pageMm.w
            : (e.clientY - r.top) / (zoom * PX_PER_MM) / pageMm.h;
        liveRef.current = { axis: gd.axis, page: idx, value: v };
        setLive(liveRef.current);
      }
      return;
    }
    const d = drawRef.current;
    if (d) {
      const r = d.el.getBoundingClientRect();
      const x = (e.clientX - r.left) / (zoom * PX_PER_MM);
      const y = (e.clientY - r.top) / (zoom * PX_PER_MM);
      let rect: Rect = {
        x: Math.min(x, d.sx),
        y: Math.min(y, d.sy),
        w: Math.abs(x - d.sx),
        h: Math.abs(y - d.sy),
      };
      const page = useDoc.getState().pages[d.pageIndex];
      if (page && !e.ctrlKey) {
        const sn = snapResize(
          rect,
          { right: x >= d.sx, left: x < d.sx, bottom: y >= d.sy, top: y < d.sy },
          buildCtx(page, []),
          1,
        );
        rect = sn.rect;
        hudSet({ pageIndex: d.pageIndex, lines: sn.lines, gaps: [], sizes: [] });
      }
      setDraft({ pageIndex: d.pageIndex, box: rect, tool: d.tool });
    }
  };
  const onDeskPointerUp = (e: RPointerEvent) => {
    const press = pressRef.current;
    pressRef.current = null;
    if (
      press &&
      !press.shift &&
      interactive &&
      !editingId &&
      !cropId &&
      !dragPan.current &&
      !gesture.current?.moved &&
      Math.hypot(e.clientX - press.x, e.clientY - press.y) < 4
    ) {
      const s = useDoc.getState();
      if (s.selection.length > 1) {
        const under = document.elementsFromPoint(e.clientX, e.clientY);
        const hit = under.find(
          (n) =>
            (n as HTMLElement).dataset?.frameId &&
            s.selection.includes((n as HTMLElement).dataset.frameId!),
        ) as HTMLElement | undefined;
        const page = s.pages[s.pageIndex];
        const id = hit?.dataset.frameId;
        if (id && page) s.select(expandGroups(page, [id]));
      }
    }
    if (dragPan.current) {
      dragPan.current = null;
      return;
    }
    const gd = guideDrag.current;
    if (gd) {
      const gl = liveRef.current;
      guideDrag.current = null;
      liveRef.current = null;
      setLive(null);
      if (!gl) return;
      const s = useDoc.getState();
      const inside = gl.value > -0.02 && gl.value < 1.02;
      if (gd.index !== null && gd.page !== gl.page) {
        const from = s.pages[gd.page];
        if (from) {
          s.select([], gd.page);
          act.setGuides(
            gd.axis,
            from.guides[gd.axis].filter((_, i) => i !== gd.index),
          );
        }
      }
      useDoc.getState().select([], gl.page);
      const page = useDoc.getState().pages[gl.page];
      if (!page) return;
      const list =
        gd.page === gl.page && gd.index !== null
          ? page.guides[gd.axis].filter((_, i) => i !== gd.index)
          : [...page.guides[gd.axis]];
      if (inside) list.push(gl.value);
      act.setGuides(gd.axis, list);
      return;
    }
    const d = drawRef.current;
    if (!d) return;
    drawRef.current = null;
    const dr = draftRef.current;
    setDraft(null);
    useSnapUi.getState().clear();
    if (!dr) return;
    const small = dr.box.w < 4 && dr.box.h < 4;
    const dflt: Record<string, [number, number]> = {
      text: [0.7, 0.22],
      composition: [0.84, 0.7],
      context: [0.84, 0.7],
      comp_context: [0.42, 0.7],
      image: [0.7, 0.45],
      shape: [0.3, 0.2],
    };
    const kind = d.tool as 'text' | 'composition' | 'context' | 'comp_context' | 'image' | 'shape';
    const shape = useView.getState().shape;
    let box: Box;
    if (small) {
      const [fw, fh] = dflt[kind] ?? [0.5, 0.3];
      const w = (shape === 'line' && kind === 'shape' ? 0.4 : fw) * pageMm.w;
      const h = (shape === 'line' && kind === 'shape' ? 0 : fh) * pageMm.h;
      box = boxFromMm({ x: d.sx - w / 2, y: d.sy - h / 2, w, h }, pageMm);
    } else box = boxFromMm(dr.box, pageMm);
    if (kind === 'shape' && shape === 'line' && !small)
      box = dr.box.w >= dr.box.h ? { ...box, h: 0 } : { ...box, w: 0 };
    useDoc.getState().select([], d.pageIndex);
    const f = act.create(kind, box, shape);
    // A drawn text box is selected (outline and handles), not edited: one click selects, a double click types.
    void f;
    useView.getState().set({ tool: 'select', editingId: null });
  };

  const startGuide = (axis: 'x' | 'y', e: RPointerEvent) => {
    e.preventDefault();
    deskRef.current?.setPointerCapture(e.pointerId);
    guideDrag.current = { axis, page: useDoc.getState().pageIndex, index: null };
  };
  const startGuideExisting = (pi: number) => (axis: 'x' | 'y', index: number, e: RPointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    deskRef.current?.setPointerCapture(e.pointerId);
    useDoc.getState().select([], pi);
    guideDrag.current = { axis, page: pi, index };
  };

  const onDouble = (e: React.MouseEvent) => {
    if (!interactive) return;
    // With dragArea the selected frame sits under Moveable's drag area, and the second click of a double click lands on
    // it: look at everything under the pointer, and let the drag area stand for the selected frame.
    const under = document.elementsFromPoint(e.clientX, e.clientY);
    const hit = under.find(
      (n) => (n as HTMLElement).dataset?.frameId || n.classList.contains('moveable-area'),
    ) as HTMLElement | undefined;
    const id = hit?.dataset.frameId ?? (hit && selection.length === 1 ? selection[0] : undefined);
    if (!id) return;
    const frame = pages[pageIndex]?.frames.find((x) => x.id === id);
    if (!frame || frame.locked) return;
    if (frame.type === 'text') useView.getState().set({ editingId: frame.id, cropId: null });
    else if (frame.type === 'image' && frame.asset_id)
      useView.getState().set({ cropId: frame.id, editingId: null });
    else if (frame.type === 'image')
      void addPictures(undefined, { frameId: frame.id, pageId: pages[pageIndex]?.id });
  };

  const risoOffsets = useMemo(
    () => misregistration(zine.id, risoShown.inks, risoView.offset),
    [zine.id, risoShown.inks, risoView.offset],
  );
  // Whole-pixel translation and no `will-change`: the world is repainted at the scale it is shown at, so text is drawn
  // from its outlines at every zoom, not from a bitmap stretched from the scale it was first drawn at.
  const world: CSSProperties = {
    transform: `translate(${Math.round(pan.x)}px, ${Math.round(pan.y)}px) scale(${zoom})`,
  };
  const cropFrame = cropId ? pages[pageIndex]?.frames.find((f) => f.id === cropId) : undefined;
  // The cells of the open book, left to right: a page, or nothing where the cover / an odd last page has no partner.
  const cells: (number | undefined)[] =
    pages.length > 1
      ? [spread.find((i) => slotOf(i) === 'left'), spread.find((i) => slotOf(i) === 'right')]
      : [0];
  const cursor = space || tool === 'hand' ? 'grab' : tool !== 'select' ? 'crosshair' : 'default';
  const hairMm = 1 / (zoom * PX_PER_MM);

  return (
    <div
      className="studio-canvas"
      data-testid="studio-canvas"
      data-zoom={zoom.toFixed(3)}
      data-turning={turning || undefined}
      data-pan={`${Math.round(pan.x)},${Math.round(pan.y)}`}
      aria-busy={frozen || undefined}
    >
      {frozen ? <div className="studio-canvas__block" data-testid="canvas-block" /> : null}
      {rulers ? (
        <>
          <div className="studio-ruler-corner" />
          <Ruler
            orientation="h"
            origin={pan.x}
            zoom={zoom}
            length={size.w}
            onGuideStart={startGuide}
          />
          <Ruler
            orientation="v"
            origin={pan.y}
            zoom={zoom}
            length={size.h}
            onGuideStart={startGuide}
          />
        </>
      ) : null}
      <ContextMenu actions={quick.actions} onAction={quick.onAction}>
        <div
          ref={deskRef}
          className={`studio-desk ${rulers ? 'has-rulers' : ''} ${turning ? 'is-turning' : ''}`}
          style={{ cursor }}
          onPointerDown={onDeskPointerDown}
          onPointerMove={onDeskPointerMove}
          onPointerUp={onDeskPointerUp}
          onDoubleClick={onDouble}
          onContextMenu={(e) => {
            const f = (e.target as HTMLElement).closest<HTMLElement>('[data-frame-id]');
            if (f && !useDoc.getState().selection.includes(f.dataset.frameId!))
              useDoc.getState().select([f.dataset.frameId!]);
          }}
        >
          <PagesContext.Provider value={pages}>
            <div ref={worldRef} className="studio-world" style={world}>
              {risoPreview ? <InkLayerFilters inks={risoShown.inks} cat={cat} /> : null}
              <InkFilters />
              {cells.map((pi, cell) => {
                if (pi === undefined)
                  return (
                    <div
                      key={`spacer-${cell}`}
                      className="studio-spacer"
                      aria-hidden="true"
                      style={{ width: `${pageMm.w}mm`, height: `${pageMm.h}mm` }}
                    />
                  );
                const page = pages[pi];
                if (!page) return null;
                return (
                  <div
                    key={page.id}
                    className={`studio-page ${pi === pageIndex ? 'is-active' : ''}`}
                    data-page-index={pi}
                    data-slot={slotOf(pi)}
                    data-paired={spread.length === 2 ? 'true' : undefined}
                    style={{ width: `${pageMm.w}mm`, height: `${pageMm.h}mm` }}
                  >
                    <span
                      className="studio-page__label"
                      style={{
                        fontSize: `${11 / (zoom * PX_PER_MM)}mm`,
                        top: `${-22 / (zoom * PX_PER_MM)}mm`,
                      }}
                    >
                      Page {pi + 1}
                    </span>
                    {risoPreview ? (
                      <RenderEnvContext.Provider value={env}>
                        <RisoPagePreview
                          page={page}
                          env={{ ...env, mode: 'view', editingId: null }}
                          offsets={risoOffsets}
                          grain={risoView.grain}
                        />
                      </RenderEnvContext.Provider>
                    ) : (
                      <PageView page={page} env={env} pageIndex={pi} />
                    )}
                    {!risoPreview ? (
                      <PageOverlays
                        pageIndex={pi}
                        w={pageMm.w}
                        h={pageMm.h}
                        format={zine.format}
                        overlays={overlays}
                        guides={page.guides}
                        zoom={zoom}
                        onGuideDown={interactive ? startGuideExisting(pi) : undefined}
                      />
                    ) : null}
                    {live && live.page === pi ? (
                      <div
                        className={`ov-guide ov-guide--${live.axis} is-live`}
                        style={
                          live.axis === 'x'
                            ? { left: `${live.value * pageMm.w}mm`, width: `${hairMm}mm` }
                            : { top: `${live.value * pageMm.h}mm`, height: `${hairMm}mm` }
                        }
                      />
                    ) : null}
                    {draft && draft.pageIndex === pi ? (
                      <div
                        className={`studio-draft studio-draft--${draft.tool}`}
                        style={{
                          left: `${draft.box.x}mm`,
                          top: `${draft.box.y}mm`,
                          width: `${draft.box.w}mm`,
                          height: `${draft.box.h}mm`,
                        }}
                      />
                    ) : null}
                  </div>
                );
              })}
              {ts.active ? (
                <PageLeaf
                  key={ts.active.id}
                  turn={ts.active}
                  pages={pages}
                  pageMm={pageMm}
                  env={env}
                  durationMs={turnDuration(ts)}
                  onDone={endTurn}
                />
              ) : null}
            </div>
          </PagesContext.Provider>
          {interactive && targets.length > 0 && !editingId && !cropId ? (
            <Moveable
              ref={moveRef}
              target={targets}
              container={deskRef.current}
              origin={false}
              draggable={!anyLocked}
              resizable={selFrames.length > 0 && !anyLocked}
              rotatable={selFrames.length > 0 && !anyLocked}
              keepRatio={shift}
              throttleDrag={0}
              throttleResize={0}
              throttleRotate={0}
              snappable={false}
              dragArea
              renderDirections={
                selFrames.length > 0 && !anyLocked
                  ? ['nw', 'n', 'ne', 'w', 'e', 'sw', 's', 'se']
                  : []
              }
              rotationPosition={selFrames.length > 1 ? 'bottom' : 'top'}
              onDragStart={(e) => onDragStart(e as unknown as PtrEvent)}
              onDrag={(e) => onDrag(e as unknown as PtrEvent)}
              onDragEnd={() => finish('Move')}
              onDragGroupStart={(e) => onDragStart(e as unknown as PtrEvent)}
              onDragGroup={(e) => onDrag(e as unknown as PtrEvent)}
              onDragGroupEnd={() => finish('Move')}
              onResizeStart={(e) =>
                onResizeStart(e as unknown as PtrEvent & { direction: number[] })
              }
              onResize={(e) => onResize(e as unknown as PtrEvent)}
              onResizeEnd={() => finish('Resize')}
              onResizeGroupStart={(e) =>
                onResizeStart(e as unknown as PtrEvent & { direction: number[] })
              }
              onResizeGroup={(e) => onResize(e as unknown as PtrEvent)}
              onResizeGroupEnd={() => finish('Resize')}
              onRotateStart={(e) => onRotateStart(e as unknown as PtrEvent)}
              onRotate={(e) => onRotate(e as unknown as PtrEvent)}
              onRotateEnd={() => finish('Rotate')}
              onRotateGroupStart={(e) => onRotateStart(e as unknown as PtrEvent)}
              onRotateGroup={(e) => onRotate(e as unknown as PtrEvent)}
              onRotateGroupEnd={() => finish('Rotate')}
            />
          ) : null}
          {interactive ? <PictureOverlays deskRef={deskRef} spread={spread} /> : null}
        </div>
      </ContextMenu>
      {cropFrame && cropFrame.type === 'image' ? (
        <CropMode frame={cropFrame} pageMm={pageMm} zoom={zoom} worldRef={worldRef} />
      ) : null}
      {previewMode === 'none' ? (
        <SpreadNav
          rect={{
            left: pan.x + (rulers ? 20 : 0),
            top: pan.y + (rulers ? 20 : 0),
            width: spreadWmm * PX_PER_MM * zoom,
            height: pageMm.h * PX_PER_MM * zoom,
          }}
          size={size}
        />
      ) : null}
      <div className="studio-zoom studio-float" role="group" aria-label="Zoom">
        <button
          type="button"
          aria-label="Zoom out"
          onClick={() => window.dispatchEvent(new Event('zine:zoomout'))}
        >
          −
        </button>
        <button
          type="button"
          className="studio-zoom__val"
          aria-label={`${Math.round(zoom * 100)}% zoom, fit to window`}
          onClick={() => window.dispatchEvent(new Event('zine:fit'))}
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          aria-label="Zoom in"
          onClick={() => window.dispatchEvent(new Event('zine:zoomin'))}
        >
          +
        </button>
      </div>
    </div>
  );
}
