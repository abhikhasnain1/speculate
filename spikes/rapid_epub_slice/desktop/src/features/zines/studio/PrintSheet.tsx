// The imposed sheet (or the reader pages) as it will print, drawn from the real pages with the cut, fold and
// registration marks over it. One component for the print preview and the Export dialog, so what the dialog shows is
// what the preview shows: the dialog's format and its marks switch drive `fmt` and `marks`. Geometry comes from
// zines/impose.ts (a port of impose.py). It draws at the largest size that fits `maxW` x `maxH` (CSS px).
import { useMemo } from 'react';
import { finishedSize } from '../model';
import type { ZineFormat } from '../model';
import { geometry, instruction, paperSize, placements, sheetMarks, sheetSpecs } from '../impose';
import { makeEnv } from '../render/env';
import { PageView } from '../render/PageView';
import { PagesContext } from '../render/linked';
import { useCatalogue } from '../api';
import { useDoc } from '../store';

const PX = 96 / 25.4;

export type SheetFormat = 'imposed' | 'reader' | 'separations';

export interface PrintSheetProps {
  fmt: SheetFormat;
  /** Cut, fold and registration marks (and the line of instructions under the sheet). */
  marks: boolean;
  paper: string;
  /** Which sheet of a multi-sheet zine, 1-based. */
  sheet: string;
  maxW: number;
  maxH: number;
}

export function PrintSheet({ fmt, marks, paper, sheet, maxW, maxH }: PrintSheetProps) {
  const zine = useDoc((s) => s.zine)!;
  const pages = useDoc((s) => s.pages);
  const cat = useCatalogue();
  const size = finishedSize(zine);
  const env = useMemo(
    () =>
      makeEnv({
        zineId: zine.id,
        pageW: size.w,
        pageH: size.h,
        riso: zine.riso,
        cat,
        mode: 'thumb',
      }),
    [zine.id, size.w, size.h, zine.riso, cat],
  );

  if (fmt === 'reader' || zine.format === 'reader') {
    return (
      <div className="preview__reader" data-testid="print-reader">
        {pages.map((p, i) => (
          <div
            key={p.id}
            className="preview__page"
            style={{ width: size.w * PX * 0.5, height: size.h * PX * 0.5 }}
          >
            <div style={{ transform: 'scale(0.5)', transformOrigin: '0 0' }}>
              <PagesContext.Provider value={pages}>
                <PageView page={p} env={env} />
              </PagesContext.Provider>
            </div>
            <span>{i + 1}</span>
          </div>
        ))}
      </div>
    );
  }

  const specs = sheetSpecs(zine.format as Exclude<ZineFormat, 'reader'>);
  const spec = specs[Math.min(specs.length, Number(sheet)) - 1] ?? specs[0]!;
  const p = paperSize(paper, zine.custom_mm);
  let geo;
  try {
    geo = geometry(p.w, p.h);
  } catch {
    geo = null;
  }
  if (!geo)
    return (
      <p className="studio-hint" role="alert">
        That paper is too small for this zine. Choose a larger sheet.
      </p>
    );
  const scale = Math.max(0.05, Math.min(1.6, maxW / (p.w * PX), maxH / (p.h * PX))); // preview px per CSS px
  const k = PX * scale;
  return (
    <div
      className="preview__sheet"
      style={{ width: p.w * k, height: p.h * k }}
      data-testid="print-sheet"
      data-sheet={spec.number}
      data-paper={paper}
      data-marks={marks ? 'on' : 'off'}
    >
      {placements(spec, geo).map((pl) => {
        const page = pages[pl.page - 1];
        const sc = pl.w / size.w;
        return (
          <div
            key={pl.page}
            className="preview__panel"
            data-page={pl.page}
            data-rot={pl.rotation}
            style={{
              left: pl.x * k,
              top: pl.y * k,
              width: pl.w * k,
              height: pl.h * k,
              transform: pl.rotation === 180 ? 'rotate(180deg)' : undefined,
            }}
          >
            {page ? (
              <div
                style={{
                  transform: `scale(${sc * scale})`,
                  transformOrigin: '0 0',
                  width: size.w * PX,
                  height: size.h * PX,
                }}
              >
                <PagesContext.Provider value={pages}>
                  <PageView page={page} env={env} />
                </PagesContext.Provider>
              </div>
            ) : null}
            <b className="preview__n">{pl.page}</b>
          </div>
        );
      })}
      {marks ? (
        <svg
          className="preview__marks"
          data-testid="print-marks"
          width={p.w * k}
          height={p.h * k}
          viewBox={`0 0 ${p.w} ${p.h}`}
          aria-hidden="true"
        >
          {sheetMarks(geo).map((l, i) => (
            <line
              key={i}
              x1={l.x1}
              y1={l.y1}
              x2={l.x2}
              y2={l.y2}
              className={`mk mk--${l.kind}`}
              strokeDasharray={l.kind === 'fold' ? '1.6 1.2' : undefined}
            />
          ))}
        </svg>
      ) : null}
      {marks ? (
        <p className="preview__instr" style={{ fontSize: Math.max(4, 10 * Math.min(1, scale)) }}>
          {instruction(spec)}
        </p>
      ) : null}
    </div>
  );
}
