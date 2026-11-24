export interface HoverInfo {
  title: string;
  meta?: string;
  body?: string;
}

/** Hover card shared by the 2D and 3D views (source, page, score, first words). It never takes the pointer. */
export function HoverCard({
  info,
  x,
  y,
  width,
  height,
}: {
  info: HoverInfo;
  x: number;
  y: number;
  width: number;
  height: number;
}) {
  const W = 260;
  const flipX = x + 16 + W > width - 6;
  const flipY = y + 16 + 110 > height - 6;
  const left = Math.max(6, flipX ? x - W - 14 : x + 14);
  const top = Math.max(6, flipY ? y - 110 - 10 : y + 14);
  return (
    <div
      className="sp-obs-hover"
      style={{ left, top, width: W }}
      data-testid="hover-card"
      aria-hidden="true"
    >
      <div className="sp-obs-hover__title">{info.title}</div>
      {info.meta ? <div className="sp-obs-hover__meta">{info.meta}</div> : null}
      {info.body ? <div className="sp-obs-hover__body">{info.body}</div> : null}
    </div>
  );
}
