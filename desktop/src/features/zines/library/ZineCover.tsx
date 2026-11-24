// A zine's cover, drawn by the page renderer (no engine round trip), or a styled title card when page 1 is empty.
import { useMemo } from 'react';
import { useCatalogue, useZineCover } from '../api';
import { finishedSize, isEmptyPage } from '../model';
import type { ZineV2 } from '../model';
import { makeEnv } from '../render/env';
import { PageView } from '../render/PageView';
import '../render/render.css';

const PX = 96 / 25.4;

export function TitleCard({
  zine,
  height,
}: {
  zine: Pick<ZineV2, 'title' | 'format' | 'page_size' | 'custom_mm' | 'finished_size_mm'>;
  height: number;
}) {
  const size = finishedSize(zine);
  const w = (size.w / size.h) * height;
  return (
    <div className="zcover zcover--card" style={{ width: w, height }} aria-hidden="true">
      <div className="zcover__bar" />
      <div className="zcover__title" style={{ fontSize: Math.max(11, height * 0.09) }}>
        {zine.title || 'Untitled zine'}
      </div>
    </div>
  );
}

export function ZineCover({
  zine,
  height = 96,
  eager = true,
  hires = false,
}: {
  zine: ZineV2;
  height?: number;
  eager?: boolean;
  hires?: boolean;
}) {
  const q = useZineCover(zine.id, eager);
  const cat = useCatalogue();
  const size = finishedSize(zine);
  const page = q.data?.pages?.[0];
  const env = useMemo(
    () =>
      makeEnv({
        zineId: zine.id,
        pageW: size.w,
        pageH: size.h,
        riso: q.data?.riso ?? zine.riso,
        cat,
        mode: hires ? 'view' : 'thumb',
      }),
    [zine.id, size.w, size.h, q.data?.riso, zine.riso, hires, cat],
  );
  if (!page || isEmptyPage(page)) return <TitleCard zine={zine} height={height} />;
  const k = height / (size.h * PX);
  return (
    <div
      className="zcover"
      style={{ width: size.w * PX * k, height }}
      data-testid="zine-cover"
      aria-hidden="true"
    >
      <div
        style={{
          transform: `scale(${k})`,
          transformOrigin: '0 0',
          position: 'absolute',
          left: 0,
          top: 0,
          pointerEvents: 'none',
        }}
      >
        <PageView page={page} env={env} />
      </div>
    </div>
  );
}
