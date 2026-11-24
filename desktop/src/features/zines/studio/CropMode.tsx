// Crop mode for a picture frame: drag the picture inside the frame, zoom with a slider or the wheel, and the focal point
// follows. The whole picture is shown dimmed outside the frame so you can see what is cropped away.
import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { Button, Slider } from '../../../ui';
import type { Box, ImageFrame } from '../model';
import { assetPath } from '../api';
import { useAsset } from '../assets';
import { clampCrop, cropFromFocal, cropPlacement, cropZoom } from '../render/image';
import { useDoc, useView } from '../store';
import { act } from './actions';
import { PX_PER_MM } from './overlays';

interface Props {
  frame: ImageFrame;
  pageMm: { w: number; h: number };
  zoom: number;
  worldRef: RefObject<HTMLDivElement | null>;
}

export function CropMode({ frame, pageMm, zoom, worldRef }: Props) {
  const asset = useAsset(frame.asset_id ? assetPath(frame.asset_id, { maxEdge: 1600 }) : null);
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; crop: Box } | null>(null);
  const fw = frame.box.w * pageMm.w;
  const fh = frame.box.h * pageMm.h;
  const crop: Box | null = asset
    ? frame.fit === 'crop' && frame.crop
      ? frame.crop
      : cropFromFocal(1, frame.focal, asset.width, asset.height, fw, fh)
    : null;
  const z = asset && crop ? cropZoom(crop, asset.width, asset.height, fw, fh) : 1;

  // Keep the overlay glued to the frame while zooming and panning the canvas.
  const place = () => {
    const world = worldRef.current;
    const el = ref.current;
    if (!world || !el) return;
    const target = world.querySelector<HTMLElement>(`[data-frame-id="${CSS.escape(frame.id)}"]`);
    if (!target) return;
    const wr = world.parentElement!.getBoundingClientRect();
    const r = target.getBoundingClientRect();
    el.style.left = `${r.left - wr.left}px`;
    el.style.top = `${r.top - wr.top}px`;
    el.style.width = `${r.width}px`;
    el.style.height = `${r.height}px`;
  };
  useEffect(place);

  const set = (c: Box, focalOf?: { x: number; y: number }) => {
    const cc = clampCrop(c);
    act.update(
      {
        fit: 'crop',
        crop: cc,
        focal: focalOf ?? { x: cc.x + cc.w / 2, y: cc.y + cc.h / 2 },
      } as Partial<ImageFrame>,
      'Crop',
      'crop',
    );
  };
  const exit = () => useView.getState().set({ cropId: null });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter') {
        e.preventDefault();
        exit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!asset || !crop) return null;
  const p = cropPlacement(crop, asset.width, asset.height, fw, fh);
  const px = zoom * PX_PER_MM;
  const onDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, crop };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    // Dragging the picture right moves the crop window left.
    const picWmm = (p.width / 100) * fw;
    const picHmm = (p.height / 100) * fh;
    const dx = (e.clientX - d.x) / px / picWmm;
    const dy = (e.clientY - d.y) / px / picHmm;
    set({ ...d.crop, x: d.crop.x - dx, y: d.crop.y - dy });
  };
  const onWheel = (e: React.WheelEvent) => {
    const next = Math.max(1, Math.min(8, z * Math.exp(-e.deltaY * 0.002)));
    zoomTo(next);
  };
  const zoomTo = (next: number) => {
    const centre = { x: crop.x + crop.w / 2, y: crop.y + crop.h / 2 };
    set(cropFromFocal(next, centre, asset.width, asset.height, fw, fh), centre);
  };

  return (
    <div className="studio-crop studio-float" data-testid="crop-mode" ref={ref} data-no-select="">
      <div
        className="studio-crop__stage"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={() => (drag.current = null)}
        onWheel={onWheel}
      >
        <img
          className="studio-crop__ghost"
          src={asset.url}
          alt=""
          draggable={false}
          style={{
            left: `${p.left}%`,
            top: `${p.top}%`,
            width: `${p.width}%`,
            height: `${p.height}%`,
          }}
        />
        <div className="studio-crop__clip">
          <img
            src={asset.url}
            alt=""
            draggable={false}
            style={{
              left: `${p.left}%`,
              top: `${p.top}%`,
              width: `${p.width}%`,
              height: `${p.height}%`,
            }}
          />
        </div>
      </div>
      <div className="studio-crop__bar" onPointerDown={(e) => e.stopPropagation()}>
        <Slider
          label="Zoom"
          value={z}
          min={1}
          max={8}
          step={0.05}
          onValueChange={zoomTo}
          formatValue={(v) => `${Math.round(v * 100)}%`}
        />
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            useDoc.getState();
            act.update(
              { fit: 'cover', crop: null, focal: { x: 0.5, y: 0.5 } } as Partial<ImageFrame>,
              'Reset crop',
            );
          }}
        >
          Reset
        </Button>
        <Button variant="primary" size="sm" onClick={exit}>
          Done
        </Button>
      </div>
    </div>
  );
}
