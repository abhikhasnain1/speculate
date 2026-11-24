// Applying a layout replaces everything on the page, so a page with content asks first. Undo stays available.
import { useEffect } from 'react';
import { create } from 'zustand';
import { ConfirmDialog } from '../../../ui';
import type { Frame } from '../model';
import { layoutName } from '../layouts';
import { useDoc } from '../store';
import { act } from './actions';

interface Ask {
  frames: Frame[];
  origin: string;
  pageIndex: number;
}
export const useLayoutAsk = create<{ ask: Ask | null; set: (a: Ask | null) => void }>((set) => ({
  ask: null,
  set: (ask) => set({ ask }),
}));

/** Apply a layout to the current page now when it is empty, otherwise ask first. */
export function requestLayout(frames: Frame[], origin: string): void {
  const s = useDoc.getState();
  const page = s.pages[s.pageIndex];
  if (!page) return;
  if (page.frames.length === 0) act.applyLayout(frames, origin, s.pageIndex);
  else useLayoutAsk.getState().set({ frames, origin, pageIndex: s.pageIndex });
}

export function LayoutConfirm() {
  const ask = useLayoutAsk((s) => s.ask);
  const count = useDoc((s) => (ask ? (s.pages[ask.pageIndex]?.frames.length ?? 0) : 0));
  // A question left over from another zine must not come back.
  useEffect(() => () => useLayoutAsk.getState().set(null), []);
  if (!ask) return null;
  const name = layoutName(ask.origin);
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => {
        if (!o) useLayoutAsk.getState().set(null);
      }}
      title={`Use the “${name}” layout?`}
      description={`Page ${ask.pageIndex + 1} has ${count} ${count === 1 ? 'frame' : 'frames'}. The layout replaces ${count === 1 ? 'it' : 'all of them'} with its own empty frames. You can undo this.`}
      confirmLabel="Replace page"
      onConfirm={() => act.applyLayout(ask.frames, ask.origin, ask.pageIndex)}
    />
  );
}
