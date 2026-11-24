// Which edges of a page are folds and which is the cut when the zine is printed on one sheet.
import { CUT_COLUMNS, MINI8_CELLS, sheetSpecs } from '../impose';
import type { ZineFormat } from '../model';

export const COVER_CELL_PAGE = 1;
export interface FoldEdge {
  side: 'top' | 'bottom' | 'left' | 'right';
  kind: 'fold' | 'cut';
}

/** Edges of page `pageIndex` (0-based), in the page's own reading orientation. */
export function foldEdges(format: ZineFormat, pageIndex: number): FoldEdge[] {
  if (format === 'reader') return [];
  const specs = sheetSpecs(format);
  const number = pageIndex + 1;
  const spec = specs.find((s) => number in s.cells);
  const cell = spec?.cells[number] ?? MINI8_CELLS[((number - 1) % 8) + 1];
  if (!cell) return [];
  const [row, col, rot] = cell;
  const out: FoldEdge[] = [];
  // Edge towards the sheet centre: a cut in the middle two columns, a fold elsewhere.
  const centre: FoldEdge['kind'] = (CUT_COLUMNS as readonly number[]).includes(col)
    ? 'cut'
    : 'fold';
  const centreSide = row === 0 ? 'bottom' : 'top';
  // A panel printed upside down shows that edge on the opposite side of its own orientation.
  const flip = (s: FoldEdge['side']): FoldEdge['side'] =>
    rot === 180 ? ({ top: 'bottom', bottom: 'top', left: 'right', right: 'left' } as const)[s] : s;
  out.push({ side: flip(centreSide), kind: centre });
  if (col > 0) out.push({ side: flip('left'), kind: 'fold' });
  if (col < 3) out.push({ side: flip('right'), kind: 'fold' });
  return out;
}
