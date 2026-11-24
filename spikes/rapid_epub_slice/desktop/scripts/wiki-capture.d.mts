export function muxAnimatedWebp(
  frames: { data: Buffer; w: number; h: number; ms: number }[],
  width: number,
  height: number,
  loops?: number,
): Buffer;
