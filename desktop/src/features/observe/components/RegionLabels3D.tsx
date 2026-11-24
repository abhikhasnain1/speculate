import { useMemo } from 'react';
import type { RegionItem } from '../../../api/types';
import { projectPoint, type View } from '../lib/camera3d';
import {
  levelForZoom,
  placeRegionLabels,
  regionCentres3D,
  regionName,
  type RegionView,
} from '../lib/regions';

/** On the 3D map the larger zoom is needed before the fine regions replace the coarse ones. */
export const FINE_ZOOM_3D = 2.5;

/**
 * Region names as billboards over the 3D map: one label at the mean of each region's dots in the layout on screen,
 * coarse regions when zoomed out and fine ones when zoomed in, dropping any label that would overlap a bigger one.
 * Draws SVG text inside the map's overlay (which never takes the pointer).
 */
export function RegionLabels3D({
  regions,
  pos,
  view,
  zoom,
  width,
  height,
  blocked,
}: {
  regions: RegionView;
  /** The map's positions on screen (flat x, y, z), in the same space `view` projects. */
  pos: ArrayLike<number>;
  view: View;
  zoom: number;
  width: number;
  height: number;
  blocked: readonly { x: number; y: number; w: number; h: number }[];
}) {
  const level = levelForZoom(zoom, FINE_ZOOM_3D);
  const centres = useMemo(
    () => regionCentres3D(pos, level === 'fine' ? regions.pointFine : regions.pointCoarse),
    [pos, regions, level],
  );
  const items = useMemo(() => {
    const out: {
      id: number;
      x: number;
      y: number;
      text: string;
      size: number;
      region: RegionItem;
    }[] = [];
    for (const r of regions.regions) {
      if (r.level !== level) continue;
      const c = centres.get(r.id);
      if (!c) continue;
      const p = projectPoint(c, view);
      out.push({ id: r.id, x: p[0], y: p[1], text: regionName(r), size: r.size, region: r });
    }
    return out;
  }, [regions, centres, level, view]);
  const placed = useMemo(
    () => placeRegionLabels(items, width, height, blocked),
    [items, width, height, blocked],
  );
  return (
    <g data-testid="region-labels-3d" data-level={level}>
      {placed.map((l) => (
        <text
          key={l.id}
          x={l.box.x + l.box.w / 2}
          y={l.box.y + l.box.h / 2}
          dy="0.35em"
          textAnchor="middle"
          className="sp-obs-rgn3d__label"
          data-testid="region-label-3d"
          data-region={l.id}
        >
          {l.text}
        </text>
      ))}
    </g>
  );
}
