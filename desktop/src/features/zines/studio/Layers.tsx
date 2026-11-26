// Layers: the frames of the page in z order, with drag to reorder, rename, show/hide and lock.
import { useEffect, useRef, useState } from 'react';
import { InlineEdit, toastUndo } from '../../../ui';
import { FRAME_LABEL, byZ } from '../model';
import { expandGroups } from '../ops';
import { useDoc } from '../store';
import { act } from './actions';
import { BAR_ICON_PX, LIcon, TBtn } from './ui';
import type { LocalIcon } from './ui';

const ICON: Record<string, LocalIcon> = {
  text: 'composition',
  composition: 'composition',
  context: 'context',
  comp_context: 'ctxnum',
  image: 'crop',
  shape: 'rect',
};

export function Layers() {
  const pages = useDoc((s) => s.pages);
  const pageIndex = useDoc((s) => s.pageIndex);
  const selection = useDoc((s) => s.selection);
  const page = pages[pageIndex];
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  /** The row to give focus back to once a keyboard reorder has re-rendered the list. */
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    const id = refocus.current;
    if (!id) return;
    refocus.current = null;
    listRef.current?.querySelector<HTMLElement>(`[data-layer-id="${CSS.escape(id)}"]`)?.focus();
  }, [pages]);
  if (!page) return null;
  const list = byZ(page.frames).reverse(); // top first
  /** A click, like the canvas, takes the whole group: a frame in a group is never selected alone. */
  const choose = (id: string, toggle: boolean) => {
    const s = useDoc.getState();
    const whole = expandGroups(page, [id]);
    if (!toggle) return s.select(whole);
    const on = whole.every((x) => s.selection.includes(x));
    s.select(
      on ? s.selection.filter((x) => !whole.includes(x)) : [...new Set([...s.selection, ...whole])],
    );
  };
  const onRowKey = (e: React.KeyboardEvent<HTMLElement>, id: string, i: number) => {
    if (e.target !== e.currentTarget) return; // keys belong to the name field and the row's buttons
    const zIndex = list.length - 1 - i;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const up = e.key === 'ArrowUp';
      if (e.altKey) {
        // Alt+Up raises the layer (towards the top of the list), Alt+Down lowers it.
        const to = Math.max(0, Math.min(list.length - 1, zIndex + (up ? 1 : -1)));
        if (to === zIndex) return;
        refocus.current = id;
        act.moveLayer(id, to);
      } else {
        const next = e.currentTarget.parentElement?.children[i + (up ? -1 : 1)] as
          HTMLElement | undefined;
        next?.focus();
      }
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      choose(id, e.shiftKey || e.ctrlKey || e.metaKey);
    }
  };
  return (
    <div className="studio-layers" data-testid="layers">
      {list.length === 0 ? <p className="studio-hint">Nothing on this page yet.</p> : null}
      <ul
        role="listbox"
        aria-label="Layers"
        aria-multiselectable="true"
        ref={listRef}
        aria-description="Arrow keys move between layers. Enter selects. Alt plus the arrow keys moves the layer up or down."
      >
        {list.map((f, i) => {
          const zIndex = list.length - 1 - i;
          const selected = selection.includes(f.id);
          return (
            <li
              key={f.id}
              role="option"
              tabIndex={0}
              data-layer-id={f.id}
              aria-selected={selected}
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
              onKeyDown={(e) => onRowKey(e, f.id, i)}
              className={`studio-layer ${selected ? 'is-on' : ''} ${f.hidden ? 'is-hidden' : ''} ${f.locked ? 'is-locked' : ''} ${over === i ? 'is-over' : ''}`}
              draggable
              onDragStart={() => setDrag(f.id)}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(i);
              }}
              onDragEnd={() => {
                setDrag(null);
                setOver(null);
              }}
              onDrop={() => {
                if (drag && drag !== f.id) act.moveLayer(drag, zIndex);
                setDrag(null);
                setOver(null);
              }}
              onClick={(e) => choose(f.id, e.shiftKey || e.ctrlKey || e.metaKey)}
            >
              <span className="studio-layer__grip" aria-hidden="true">
                <LIcon name="drag" size={BAR_ICON_PX} />
              </span>
              <span className="studio-layer__icon" title={FRAME_LABEL[f.type]}>
                <LIcon name={ICON[f.type] ?? 'rect'} size={BAR_ICON_PX} />
              </span>
              <span className="studio-layer__name" onClick={(e) => e.stopPropagation()}>
                <InlineEdit
                  value={f.name || FRAME_LABEL[f.type]}
                  onCommit={(v) => act.rename(f.id, v.trim().slice(0, 100))}
                  label="Layer name"
                />
              </span>
              {/* the eye and the lock sit apart from the row's own click area, show on hover or focus (or when they are on),
                  and hiding says so with an Undo: a stray click on a row must not hide it unseen */}
              <span className="studio-layer__acts">
                <TBtn
                  className="studio-layer__btn"
                  label={f.hidden ? `Show ${f.name || f.type}` : `Hide ${f.name || f.type}`}
                  local={f.hidden ? 'eye-off' : 'eye'}
                  pressed={f.hidden}
                  onClick={(e) => {
                    e.stopPropagation();
                    const name = f.name || FRAME_LABEL[f.type];
                    act.hide(!f.hidden, [f.id]);
                    if (!f.hidden) toastUndo(`${name} hidden.`, () => act.hide(false, [f.id]));
                  }}
                />
                <TBtn
                  className="studio-layer__btn"
                  label={f.locked ? `Unlock ${f.name || f.type}` : `Lock ${f.name || f.type}`}
                  local={f.locked ? 'lock' : 'unlock'}
                  pressed={f.locked}
                  onClick={(e) => {
                    e.stopPropagation();
                    act.lock(!f.locked, [f.id]);
                  }}
                />
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
