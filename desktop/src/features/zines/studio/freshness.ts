// Which copy of the zine does the studio show? The engine's, unless unsaved work is on screen.
import { useEffect } from 'react';
import type { ZineV2 } from '../model';
import { useDoc, useView } from '../store';

/**
 * Load the engine's copy on the first visit, and again when the engine holds a newer revision than the one on screen
 * (an "Add to zine" from Compose, a rename or a duplicate made while the studio was closed) provided nothing on screen
 * is unsaved. Unsaved work is never replaced: autosave sorts that out, with a conflict if it must.
 */
export function useFreshZine(data: ZineV2 | undefined): void {
  useEffect(() => {
    if (!data) return;
    const doc = useDoc.getState();
    const open = doc.zine;
    const newer =
      !!open &&
      open.id === data.id &&
      data.revision > open.revision &&
      doc.saveState === 'saved' &&
      doc.version === doc.savedVersion;
    if (open?.id === data.id && !newer) return;
    doc.load(data);
    useView
      .getState()
      .set({ tool: 'select', editingId: null, cropId: null, previewMode: 'none', fitted: true });
  }, [data]);
}
