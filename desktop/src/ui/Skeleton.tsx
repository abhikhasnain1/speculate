import type { CSSProperties } from 'react';
import { cx } from './cx';

export interface SkeletonProps {
  width?: number | string;
  height?: number | string;
  radius?: number | string;
  className?: string;
  style?: CSSProperties;
}

export function Skeleton({ width = '100%', height = 14, radius, className, style }: SkeletonProps) {
  return (
    <span
      className={cx('sp-skel', className)}
      style={{ width, height, borderRadius: radius, ...style }}
      aria-hidden="true"
    />
  );
}

/** A list row placeholder matching ListRow metrics. */
export function SkeletonRow() {
  return (
    <div className="sp-skel-row" aria-hidden="true">
      <Skeleton width={36} height={36} radius={8} />
      <div className="sp-skel-row__text">
        <Skeleton width="38%" height={14} />
        <Skeleton width="62%" height={12} />
      </div>
      <Skeleton width={64} height={20} radius={10} />
    </div>
  );
}

export function SkeletonList({ rows = 8, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-label={label} className="sp-skel-list">
      {Array.from({ length: rows }, (_, i) => (
        <SkeletonRow key={i} />
      ))}
      <span className="sp-sr-only">{label}…</span>
    </div>
  );
}
