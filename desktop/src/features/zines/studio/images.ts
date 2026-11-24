// Choosing and uploading pictures: the native dialog in the app, a file input in a plain browser (mock mode).
import { useCallback } from 'react';
import { create } from 'zustand';
import { toast } from '../../../ui';
import { useZineEndpoints } from '../api';
import { act } from './actions';
import { useDoc } from '../store';

/** What the engine takes: WebP and GIF (first frame) are converted to PNG on upload. */
export const PICTURE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif'] as const;
const PICTURE_RE = new RegExp(`\\.(${PICTURE_EXTENSIONS.join('|')})$`, 'i');
export const isPicturePath = (path: string): boolean => PICTURE_RE.test(path);

export async function pickImagePaths(multiple = true): Promise<string[]> {
  if (typeof window !== 'undefined' && window.speculate) {
    return window.speculate.openFiles({
      title: multiple ? 'Choose pictures' : 'Choose a picture',
      multiple,
      filters: [{ name: 'Pictures', extensions: [...PICTURE_EXTENSIONS] }],
    });
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp,image/gif';
    input.multiple = multiple;
    input.onchange = () => resolve([...(input.files ?? [])].map((f) => f.name));
    input.oncancel = () => resolve([]);
    input.click();
  });
}

/** What is uploading right now, so the frame (or the page) can say so. */
interface UploadState {
  frames: Record<string, number>;
  pages: Record<string, number>;
  begin: (pageId: string, frameId?: string) => void;
  end: (pageId: string, frameId?: string) => void;
}
const dec = (m: Record<string, number>, k: string): Record<string, number> => {
  const { [k]: n = 0, ...rest } = m;
  return n > 1 ? { ...rest, [k]: n - 1 } : rest;
};
export const useUploads = create<UploadState>((set) => ({
  frames: {},
  pages: {},
  begin: (pageId, frameId) =>
    set((s) => ({
      pages: { ...s.pages, [pageId]: (s.pages[pageId] ?? 0) + 1 },
      frames: frameId ? { ...s.frames, [frameId]: (s.frames[frameId] ?? 0) + 1 } : s.frames,
    })),
  end: (pageId, frameId) =>
    set((s) => ({
      pages: dec(s.pages, pageId),
      frames: frameId ? dec(s.frames, frameId) : s.frames,
    })),
}));

export function useUploadImages() {
  const ep = useZineEndpoints();
  return useCallback(
    async (zineId: string, paths: string[]): Promise<string[]> => {
      const out: string[] = [];
      for (const p of paths) {
        try {
          const r = await ep.upload(zineId, p);
          if (r.ok) out.push(r.data.asset.sha256);
          else
            toast({
              tone: 'danger',
              title: 'Could not add that picture',
              description: r.error.message,
            });
        } catch (e) {
          toast({
            tone: 'danger',
            title: 'Could not add that picture',
            description: e instanceof Error ? e.message : 'The engine did not answer.',
          });
        }
      }
      return out;
    },
    [ep],
  );
}

/** Where pictures go. Without a `pageId` it is the page showing right now (read before anything is awaited). */
export interface PictureTarget {
  /** Fill this picture frame with the first picture. */
  frameId?: string;
  pageId?: string;
  /** A drop point on the page, as fractions of it: new pictures are centred there. */
  at?: { x: number; y: number };
}

const picking = new Set<string>();

/**
 * Pick (or take) pictures and add them to a page; with `frameId` set the first fills that frame. The page and the zine
 * are read before the picker opens and the upload starts, so switching page meanwhile cannot misplace the picture.
 */
export function useAddPictures() {
  const upload = useUploadImages();
  return useCallback(
    async (paths?: string[], target?: string | PictureTarget) => {
      const t: PictureTarget = typeof target === 'string' ? { frameId: target } : (target ?? {});
      const s = useDoc.getState();
      const zineId = s.zine?.id;
      const pageId =
        t.pageId ??
        (t.frameId
          ? s.pages.find((p) => p.frames.some((f) => f.id === t.frameId))?.id
          : undefined) ??
        s.pages[s.pageIndex]?.id;
      if (!zineId || !pageId) return;
      let chosen = paths;
      if (!chosen) {
        // One picker per frame (or page) at a time: a double click or Enter on the button must not open two.
        const key = t.frameId ?? pageId;
        if (picking.has(key)) return;
        picking.add(key);
        try {
          chosen = await pickImagePaths(!t.frameId);
        } finally {
          picking.delete(key);
        }
      }
      if (!chosen.length) return;
      const uploads = useUploads.getState();
      uploads.begin(pageId, t.frameId);
      let ids: string[];
      try {
        ids = await upload(zineId, chosen);
      } finally {
        uploads.end(pageId, t.frameId);
      }
      if (!ids.length || useDoc.getState().zine?.id !== zineId) return;
      if (t.frameId) {
        const placed = act.setImageAsset(t.frameId, ids[0]!, pageId);
        if (!placed)
          toast({
            tone: 'danger',
            title: 'The picture could not be placed',
            description: 'That frame is locked or no longer on the page.',
          });
        if (ids.length > 1) act.addImages(ids.slice(1), { pageId });
      } else act.addImages(ids, { pageId, at: t.at });
    },
    [upload],
  );
}
