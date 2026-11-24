// The print route: every page at trim size, one per PDF page, with CSS @page. It is rendered by the hidden PrintService
// window and signals readiness (window.__speculatePrint) after fonts, pictures and the text-fit pass have settled.
import { useEffect, useMemo, useState } from 'react';
import { useIsFetching } from '@tanstack/react-query';
import { useRoute } from '../app/router';
import { pendingAssets } from '../features/zines/assets';
import { useRisoInks, useZineDetail } from '../features/zines/api';
import { finishedSize, migratePages } from '../features/zines/model';
import { PagesContext } from '../features/zines/render/linked';
import { PageView } from '../features/zines/render/PageView';
import { makeEnv } from '../features/zines/render/env';
import type { FitInfo, Layer } from '../features/zines/render/env';
import { InkFilters } from '../features/zines/compose-effects';
import { catalogueMap } from '../features/zines/riso';
import type { PrintSignal } from './types';

declare global {
  interface Window {
    __speculatePrint?: PrintSignal;
  }
}

const PX = 96 / 25.4;

export function PrintZine({ id }: { id: string }) {
  const route = useRoute();
  const q = useZineDetail(id);
  const inks = useRisoInks().data;
  const fetching = useIsFetching();
  const scale = Number(route.query.get('scale') ?? '1') || 1;
  const sepInk = route.query.get('ink');
  const halftone = route.query.get('halftone') !== '0';
  const [fits, setFits] = useState<Record<string, FitInfo>>({});
  const zine = q.data;
  const size = zine ? finishedSize(zine) : { w: 100, h: 140 };
  const cat = useMemo(() => catalogueMap(inks?.inks), [inks]);

  const env = useMemo(() => {
    if (!zine) return null;
    const layer: Layer | null =
      sepInk && zine.riso.enabled
        ? { ink: sepInk, kind: 'separation', inks: zine.riso.inks, halftone }
        : null;
    return makeEnv({
      zineId: zine.id,
      pageW: size.w,
      pageH: size.h,
      // Printed PDFs do not carry the paper tint: the paper is whatever you print on.
      riso: { ...zine.riso, paper: '#FFFFFF' },
      cat,
      layer,
      mode: 'print',
      onFit: (fid, info) =>
        setFits((f) =>
          f[fid]?.size === info.size && f[fid]?.overflow === info.overflow
            ? f
            : { ...f, [fid]: info },
        ),
    });
  }, [zine, size.w, size.h, cat, sepInk, halftone]);

  // Readiness: fonts, pictures, data and the fit pass, stable for three polls in a row.
  useEffect(() => {
    if (q.isError) {
      window.__speculatePrint = {
        ready: false,
        error: (q.error as Error).message,
        pages: 0,
        width: 0,
        height: 0,
        title: '',
        overflow: 0,
      };
      return;
    }
    if (!zine) {
      window.__speculatePrint = {
        ready: false,
        error: null,
        pages: 0,
        width: 0,
        height: 0,
        title: '',
        overflow: 0,
      };
      return;
    }
    let stable = 0;
    let last = '';
    const timer = window.setInterval(() => {
      const imgs = [...document.querySelectorAll<HTMLImageElement>('.zp img')];
      const ok =
        document.fonts.status === 'loaded' &&
        pendingAssets() === 0 &&
        imgs.every((i) => i.complete && i.naturalWidth > 0);
      // the fitted sizes, and where aligned context rows settled
      const sig = [...document.querySelectorAll<HTMLElement>('[data-fit-size], [data-ctx-layout]')]
        .map((e) => e.dataset.fitSize ?? e.dataset.ctxLayout)
        .join(',');
      if (ok && sig === last) stable += 1;
      else stable = 0;
      last = sig;
      if (stable >= 3 && fetching === 0) {
        const overflow = document.querySelectorAll('[data-fit-overflow="true"]').length;
        window.__speculatePrint = {
          ready: true,
          error: null,
          pages: zine.pages?.length ?? 0,
          width: size.w,
          height: size.h,
          title: zine.title,
          overflow,
        };
        window.clearInterval(timer);
      }
    }, 120);
    return () => window.clearInterval(timer);
  }, [zine, q.isError, q.error, fetching, size.w, size.h]);

  if (!zine || !env) {
    return <div data-testid="print-loading" />;
  }
  const pages = migratePages(zine.pages ?? []);
  const overflowing = Object.values(fits).filter((f) => f.overflow).length;
  return (
    <div
      className="print-root"
      data-testid="print-zine"
      data-pages={pages.length}
      data-overflow={overflowing}
      data-sep={sepInk ?? ''}
    >
      <style>{`
        @page { size: ${size.w}mm ${size.h}mm; margin: 0; }
        html, body, #root { height: auto !important; min-height: 0 !important; overflow: visible !important; background: #fff !important; }
        body { margin: 0; }
        .print-root { background: #fff; }
        .print-page { width: ${size.w}mm; height: ${size.h}mm; overflow: hidden; position: relative; break-after: page; page-break-after: always; }
        .print-page:last-child { break-after: auto; page-break-after: auto; }
        @media screen { .print-root { display: flex; flex-direction: column; gap: 8mm; padding: 8mm; background: #d6d3d1; } .print-page { transform: scale(${scale}); transform-origin: 0 0; box-shadow: 0 0 0 1px #0002; } }
      `}</style>
      <InkFilters />
      <PagesContext.Provider value={pages}>
        {pages.map((p, i) => (
          <div
            key={p.id}
            className="print-page"
            data-print-page={i + 1}
            style={{ width: `${size.w}mm`, height: `${size.h}mm` }}
          >
            <PageView page={p} env={env} pageIndex={i} />
          </div>
        ))}
      </PagesContext.Provider>
      <span hidden>{PX}</span>
    </div>
  );
}
