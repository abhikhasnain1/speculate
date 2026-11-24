import type { ReactElement, SVGProps } from 'react';

export type IllustrationKind = 'pages' | 'orbit' | 'search' | 'press' | 'tray';

/**
 * Original ink illustrations for empty states. Line work in --ink, one overprinted riso offset shape
 * (multiply blend), so they read as a two-colour print in both themes.
 */
export function Illustration({
  kind = 'pages',
  ...rest
}: { kind?: IllustrationKind } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 160 120"
      width={160}
      height={120}
      fill="none"
      aria-hidden="true"
      focusable="false"
      className="sp-illo"
      {...rest}
    >
      <g className="sp-illo__pink">{PINK[kind]}</g>
      <g className="sp-illo__blue">{BLUE[kind]}</g>
      <g
        className="sp-illo__ink"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {INK[kind]}
      </g>
    </svg>
  );
}

const PINK: Record<IllustrationKind, ReactElement> = {
  pages: <rect x="52" y="22" width="62" height="78" rx="6" />,
  orbit: <circle cx="80" cy="60" r="26" />,
  search: <circle cx="72" cy="54" r="30" />,
  press: <rect x="36" y="46" width="88" height="46" rx="8" />,
  tray: <path d="M38 62h84l-8 34H46z" />,
};
const BLUE: Record<IllustrationKind, ReactElement> = {
  pages: <circle cx="112" cy="36" r="16" />,
  orbit: <circle cx="116" cy="34" r="12" />,
  search: <circle cx="116" cy="92" r="12" />,
  press: <circle cx="116" cy="32" r="16" />,
  tray: <circle cx="112" cy="36" r="14" />,
};
const INK: Record<IllustrationKind, ReactElement> = {
  pages: (
    <>
      <path d="M46 28h52a4 4 0 0 1 4 4v68a4 4 0 0 1-4 4H46a4 4 0 0 1-4-4V32a4 4 0 0 1 4-4z" />
      <path d="M54 44h36M54 54h36M54 64h22" />
      <path d="M58 20h52a4 4 0 0 1 4 4v68" opacity=".55" />
    </>
  ),
  orbit: (
    <>
      <circle cx="80" cy="60" r="9" />
      <ellipse cx="80" cy="60" rx="46" ry="16" transform="rotate(-24 80 60)" />
      <circle cx="42" cy="76" r="3.5" fill="currentColor" stroke="none" />
    </>
  ),
  search: (
    <>
      <circle cx="70" cy="52" r="26" />
      <path d="M90 72l24 24" />
      <path d="M58 46c4-6 14-8 20-2" opacity=".55" />
    </>
  ),
  press: (
    <>
      <path d="M32 92V60l48-20 48 20v32z" />
      <path d="M52 92V70h56v22M64 80h32" />
    </>
  ),
  tray: (
    <>
      <path d="M32 62h26l6 10h32l6-10h26" />
      <path d="M32 62l-4 34h104l-4-34" />
      <path d="M80 22v34M66 42l14 14 14-14" />
    </>
  ),
};
