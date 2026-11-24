import { BLEED_LEVELS } from './parts';

/**
 * SVG filters behind the "Ink bleed" style. Render once per document that shows marks; filters are referenced by id
 * (fx-bleed-1 .. fx-bleed-4). Chromium rasterises them when printing, so they survive in the PDF.
 */
export function InkFilters() {
  const levels = Array.from({ length: BLEED_LEVELS }, (_, i) => i + 1);
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="0"
      height="0"
      style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden' }}
    >
      <defs>
        {levels.map((n) => (
          <filter
            key={n}
            id={`fx-bleed-${n}`}
            x="-12%"
            y="-35%"
            width="124%"
            height="170%"
            colorInterpolationFilters="sRGB"
          >
            <feTurbulence
              type="fractalNoise"
              baseFrequency={0.035 + n * 0.012}
              numOctaves={2}
              seed={n * 7}
              result="noise"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="noise"
              scale={n * 1.8}
              xChannelSelector="R"
              yChannelSelector="G"
              result="bleed"
            />
            <feGaussianBlur in="bleed" stdDeviation={0.15 + n * 0.12} />
          </filter>
        ))}
      </defs>
    </svg>
  );
}
