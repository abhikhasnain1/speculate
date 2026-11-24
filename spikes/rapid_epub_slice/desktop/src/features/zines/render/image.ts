// Pure geometry for picture frames (crop and focal point), in percentages of the frame.
import type { Box } from '../model';

export interface Placement {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Where to put the full picture so that `crop` (fractions of the picture) fills the frame (cover semantics: the crop
 * rectangle is centred and scaled to cover, so a frame resized after cropping never distorts the picture).
 */
export function cropPlacement(
  crop: Box,
  imgW: number,
  imgH: number,
  frameW: number,
  frameH: number,
): Placement {
  const cw = crop.w * imgW;
  const ch = crop.h * imgH;
  const scale = Math.max(frameW / cw, frameH / ch);
  const picW = imgW * scale;
  const picH = imgH * scale;
  const cx = (crop.x + crop.w / 2) * picW;
  const cy = (crop.y + crop.h / 2) * picH;
  return {
    left: ((frameW / 2 - cx) / frameW) * 100,
    top: ((frameH / 2 - cy) / frameH) * 100,
    width: (picW / frameW) * 100,
    height: (picH / frameH) * 100,
  };
}

/** The largest crop with the frame's aspect, centred on a focal point (fractions). */
export function cropFromFocal(
  scale: number,
  focal: { x: number; y: number },
  imgW: number,
  imgH: number,
  frameW: number,
  frameH: number,
): Box {
  // scale 1 = the whole cover-fit area; larger zooms in.
  const frameAspect = frameW / frameH;
  let w = 1;
  let h = imgW / imgH / frameAspect;
  if (h > 1) {
    h = 1;
    w = (imgH / imgW) * frameAspect;
  }
  w = Math.min(1, w / scale);
  h = Math.min(1, h / scale);
  const x = Math.min(1 - w, Math.max(0, focal.x - w / 2));
  const y = Math.min(1 - h, Math.max(0, focal.y - h / 2));
  return { x, y, w, h };
}

/** Zoom factor (>= 1) of a crop relative to the full cover-fit crop. */
export function cropZoom(
  crop: Box,
  imgW: number,
  imgH: number,
  frameW: number,
  frameH: number,
): number {
  const full = cropFromFocal(1, { x: 0.5, y: 0.5 }, imgW, imgH, frameW, frameH);
  return Math.max(1, full.w / crop.w);
}

export function clampCrop(c: Box): Box {
  const w = Math.min(1, Math.max(0.02, c.w));
  const h = Math.min(1, Math.max(0.02, c.h));
  return { x: Math.min(1 - w, Math.max(0, c.x)), y: Math.min(1 - h, Math.max(0, c.y)), w, h };
}

/** Which ink layers an image contributes to, and how, when a riso zine is drawn plate by plate. */
export interface ImageLayer {
  ink: string;
  mode: 'halftone' | 'duotone' | 'mono';
  inks: string[];
}
export function imageLayers(filter: string, zineInks: readonly string[]): ImageLayer[] {
  if (filter.startsWith('riso:')) {
    const ink = filter.slice(5);
    return [{ ink, mode: 'halftone', inks: [...zineInks] }];
  }
  if (filter.startsWith('duotone:')) {
    const [a, b] = filter.slice(8).split(',') as [string, string];
    return [
      { ink: a, mode: 'duotone', inks: [a, b] },
      { ink: b, mode: 'duotone', inks: [a, b] },
    ];
  }
  const first = zineInks[0];
  return first ? [{ ink: first, mode: 'halftone', inks: [...zineInks] }] : [];
}
