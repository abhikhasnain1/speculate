// On an empty page: three ghost actions in the middle of the page (Add text, Add image, Use a layout).
import { useLayoutEffect, useState } from 'react';
import { Popover } from '../../../ui';
import { isEmptyPage } from '../model';
import { useDoc } from '../store';
import { act } from './actions';
import { useAddPictures } from './images';
import { LayoutPicker } from './PagesStrip';
import { LIcon } from './ui';
import { useView } from '../store';

export function GhostActions() {
  const page = useDoc((s) => s.pages[s.pageIndex]);
  const previewMode = useView((s) => s.previewMode);
  const [open, setOpen] = useState(false);
  const addPictures = useAddPictures();
  const zoom = useView((s) => s.zoom);
  const pan = useView((s) => s.pan);
  const idx = useDoc((s) => s.pageIndex);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const canvas = document.querySelector<HTMLElement>('.studio-canvas');
    const pg = document.querySelector<HTMLElement>('.studio-page.is-active');
    if (!canvas || !pg) return setPos(null);
    const c = canvas.getBoundingClientRect();
    const r = pg.getBoundingClientRect();
    setPos({ left: r.left - c.left + r.width / 2, top: r.top - c.top + r.height / 2 });
  }, [zoom, pan.x, pan.y, idx, page, previewMode]);
  // Only a page with no frames at all: a text box just added (still empty) must not be covered by the ghost buttons.
  if (!page || !isEmptyPage(page) || page.frames.some((f) => !f.hidden) || previewMode !== 'none')
    return null;
  return (
    <div
      className="studio-ghost studio-float"
      style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden' }}
      role="group"
      aria-label="Start this page"
      data-testid="ghost-actions"
      data-no-select=""
    >
      <button
        type="button"
        onClick={() => {
          const f = act.create('text', { x: 0.08, y: 0.1, w: 0.84, h: 0.3 });
          useView.getState().set({ editingId: f.id });
        }}
      >
        <LIcon name="composition" size={16} /> Add text
      </button>
      <button type="button" onClick={() => void addPictures()}>
        <LIcon name="crop" size={16} /> Add image
      </button>
      <Popover
        open={open}
        onOpenChange={setOpen}
        label="Page layouts"
        side="top"
        trigger={
          <button type="button">
            <LIcon name="spread" size={16} /> Use a layout
          </button>
        }
      >
        <LayoutPicker onDone={() => setOpen(false)} />
      </Popover>
    </div>
  );
}
