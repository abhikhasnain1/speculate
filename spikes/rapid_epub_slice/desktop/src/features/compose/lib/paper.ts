// Standard paper sizes for the Compose sheet, saved per composition in the format block as `paper`.

export type PaperId = 'a3' | 'a4' | 'a5' | 'a6' | 'b5' | 'letter' | 'legal' | 'tabloid';
export type Orientation = 'portrait' | 'landscape';

export interface PaperSetting {
  size: PaperId;
  orientation: Orientation;
}

export interface PaperSize {
  id: PaperId;
  label: string;
  /** Portrait width and height in millimetres. */
  w: number;
  h: number;
}

export const PAPERS: readonly PaperSize[] = [
  { id: 'a3', label: 'A3', w: 297, h: 420 },
  { id: 'a4', label: 'A4', w: 210, h: 297 },
  { id: 'a5', label: 'A5', w: 148, h: 210 },
  { id: 'a6', label: 'A6', w: 105, h: 148 },
  { id: 'b5', label: 'B5', w: 176, h: 250 },
  { id: 'letter', label: 'US Letter', w: 215.9, h: 279.4 },
  { id: 'legal', label: 'US Legal', w: 215.9, h: 355.6 },
  { id: 'tabloid', label: 'Tabloid', w: 279.4, h: 431.8 },
];

/** CSS pixels per millimetre (96 per inch). */
export const PX_PER_MM = 96 / 25.4;

export const DEFAULT_PAPER_LABEL = 'Window width';

const BY_ID = new Map(PAPERS.map((p) => [p.id, p]));

/** The paper stored on a composition, or null when it has none (an older composition keeps its free-width sheet). */
export function readPaper(raw: unknown): PaperSetting | null {
  if (!raw || typeof raw !== 'object') return null;
  const { size, orientation } = raw as { size?: unknown; orientation?: unknown };
  if (typeof size !== 'string' || !BY_ID.has(size as PaperId)) return null;
  return {
    size: size as PaperId,
    orientation: orientation === 'landscape' ? 'landscape' : 'portrait',
  };
}

/** Width and height in millimetres as the sheet lies on the desk. */
export function paperMm(p: PaperSetting): { w: number; h: number } {
  const s = BY_ID.get(p.size) as PaperSize;
  return p.orientation === 'landscape' ? { w: s.h, h: s.w } : { w: s.w, h: s.h };
}

/** Width and height in unzoomed CSS pixels. */
export function paperPx(p: PaperSetting): { w: number; h: number } {
  const mm = paperMm(p);
  return { w: Math.round(mm.w * PX_PER_MM), h: Math.round(mm.h * PX_PER_MM) };
}

const trim = (n: number) => String(Math.round(n * 10) / 10);

/** "210 × 297 mm" */
export function dimensions(
  p: PaperSetting | PaperId,
  orientation: Orientation = 'portrait',
): string {
  const setting = typeof p === 'string' ? { size: p, orientation } : p;
  const mm = paperMm(setting);
  return `${trim(mm.w)} × ${trim(mm.h)} mm`;
}

export function paperLabel(id: PaperId): string {
  return (BY_ID.get(id) as PaperSize).label;
}
