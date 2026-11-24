// Small studio-only controls: icons the shared set does not have (drawn on the same 24 grid, 1.5 px stroke), and a
// tool button with a rich tooltip. The shared icon set is frozen, so these live here.
import { forwardRef } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Icon, Tooltip, cx } from '../../../ui';
import type { IconName } from '../../../ui';

const PATHS = {
  select: 'M6 4l12 7-5.2 1.4L10.6 18z',
  hand: 'M9 11V5.5a1.5 1.5 0 013 0V10m0-1.5a1.5 1.5 0 013 0V11m0-1a1.5 1.5 0 013 0v5a6 6 0 01-6 6h-1.2a5 5 0 01-4-2L5 14.5a1.6 1.6 0 012.5-2L9 14',
  shape: 'M4 13h7v7H4zM15.5 9.5a4 4 0 100-8 4 4 0 000 8z',
  rect: 'M5 6h14v12H5z',
  ellipse: 'M12 6c4.4 0 8 2.7 8 6s-3.6 6-8 6-8-2.7-8-6 3.6-6 8-6z',
  line: 'M5 19L19 5',
  composition: 'M5 5h14M5 9h9M5 13h14M5 17h7',
  context: 'M4 6h16M4 10h16M4 14h10M4 18h13',
  ctxnum: 'M4 6h2M4 12h2M4 18h2M9 6h11M9 12h11M9 18h8',
  crop: 'M7 3v14h14M3 7h14v14',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  front: 'M8 8h12v12H8zM4 16V4h12',
  back: 'M4 4h12v12H4zM8 20h12V8',
  forward: 'M12 4l6 6M12 4L6 10M12 4v12M5 20h14',
  backward: 'M12 20l6-6M12 20l-6-6M12 20V8M5 4h14',
  'align-l': 'M4 4v16M8 7h12M8 14h7',
  'align-c': 'M12 4v16M5 7h14M8 14h8',
  'align-r': 'M20 4v16M4 7h12M9 14h7',
  'align-t': 'M4 4h16M7 8v12M14 8v7',
  'align-m': 'M4 12h16M7 5v14M14 8v8',
  'align-b': 'M4 20h16M7 4v12M14 9v7',
  'dist-h': 'M4 4v16M20 4v16M10 8h4v8h-4z',
  'dist-v': 'M4 4h16M4 20h16M8 10h8v4H8z',
  group: 'M4 4h6v6H4zM14 14h6v6h-6zM10 7h4v7',
  ungroup: 'M4 4h6v6H4zM14 14h6v6h-6z',
  lock: 'M7 11V8a5 5 0 0110 0v3M5 11h14v9H5z',
  unlock: 'M7 11V8a5 5 0 019.6-2M5 11h14v9H5z',
  rotate: 'M20 12a8 8 0 11-2.6-5.9M20 4v5h-5',
  ruler: 'M3 17L17 3l4 4L7 21zM8 12l2 2M11 9l2 2M14 6l2 2',
  print: 'M7 9V4h10v5M7 17H5v-6h14v6h-2M7 14h10v6H7z',
  fold: 'M4 6h16v12H4zM12 6v12',
  riso: 'M9 15a6 6 0 100-12 6 6 0 000 12zM15 21a6 6 0 100-12 6 6 0 000 12z',
  pages: 'M7 3h10v18H7zM3 6v12M21 6v12',
  inspector: 'M4 5h16v14H4zM14 5v14',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 100-6 3 3 0 000 6z',
  'eye-off':
    'M3 3l18 18M10 6.2A9 9 0 0112 6c6 0 10 6 10 6a17 17 0 01-3 3.5M6.5 7.5C4 9.2 2 12 2 12s4 7 10 7a9 9 0 004-1M9.9 9.9a3 3 0 004.2 4.2',
  drag: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  copy: 'M9 9h11v11H9zM5 15V4h11',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  check: 'M5 13l4 4L19 7',
  close: 'M6 6l12 12M18 6L6 18',
  fold2: 'M3 5l6 2 6-2 6 2v12l-6-2-6 2-6-2z',
  guide: 'M12 3v18M3 12h18',
  spread: 'M3 6h8v12H3zM13 6h8v12h-8z',
  arrowdown: 'M12 5v14M6 13l6 6 6-6',
  // Bar icons added with the one-toolbar pass: the same 24 grid and 1.5 px stroke as the shared set.
  'fit-fill': 'M7 7h10v10H7zM3 12h4M17 12h4M12 3v4M12 17v4',
  'fit-whole': 'M3 5h18v14H3zM8 9h8v6H8z',
  arrange: 'M4 4v16M20 4v16M8 7h8v4H8zM8 14h8v3H8z',
  'match-w': 'M4 5v14M20 5v14M7 12h10M7 12l3-3M7 12l3 3M17 12l-3-3M17 12l-3 3',
  'match-h': 'M5 4h14M5 20h14M12 7v10M12 7L9 10M12 7l3 3M12 17l-3-3M12 17l3-3',
  'match-wh': 'M4 4h16v16H4zM8 8h8v8H8z',
  corner: 'M5 19V11a6 6 0 016-6h8',
  outline: 'M5 5h14v14H5zM9 9h6v6H9z',
  'match-compose': 'M4 12a8 8 0 0113.7-5.6L20 9M20 4v5h-5M20 12a8 8 0 01-13.7 5.6L4 15M4 20v-5h5',
  version: 'M20 12a8 8 0 11-2.6-5.9M20 4v5h-5M12 8.5v4l2.5 1.5',
} as const;
export type LocalIcon = keyof typeof PATHS;

export function LIcon({ name, size = 18 }: { name: LocalIcon; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={size >= 24 ? 1.5 : Math.round(((1.5 * 24) / size) * 100) / 100}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className="sp-icon"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

/**
 * The one size of an icon on any studio bar (context toolbar, format bar, tool palette, inspector rows), and the one
 * height of any control on them. studio.css reads the same numbers as --bar-h and --bar-icon.
 */
export const BAR_ICON_PX = 18;
export const BAR_CONTROL_PX = 32;

export interface TBtnProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children' | 'aria-label'
> {
  label: string;
  /** The tooltip, when it says more than the accessible name. */
  tip?: string;
  shortcut?: string;
  local?: LocalIcon;
  icon?: IconName;
  pressed?: boolean;
  disabledReason?: string;
  text?: ReactNode;
}

/** A 32 px toolbar button with an 18 px icon and a tooltip that names the shortcut. */
export const TBtn = forwardRef<HTMLButtonElement, TBtnProps>(function TBtn(
  { label, tip, shortcut, local, icon, pressed, disabledReason, text, className, onClick, ...rest },
  ref,
) {
  return (
    <Tooltip content={tip ?? label} shortcut={shortcut} disabledReason={disabledReason}>
      <button
        ref={ref}
        type="button"
        className={cx(
          'studio-tbtn',
          pressed && 'is-pressed',
          disabledReason && 'is-disabled',
          className,
        )}
        aria-label={label}
        aria-pressed={pressed}
        aria-disabled={disabledReason ? true : undefined}
        onClick={(e) => {
          if (disabledReason) {
            e.preventDefault();
            return;
          }
          onClick?.(e);
        }}
        {...rest}
      >
        {local ? (
          <LIcon name={local} size={BAR_ICON_PX} />
        ) : icon ? (
          <Icon name={icon} size={BAR_ICON_PX} />
        ) : null}
        {text ? <span className="studio-tbtn__text">{text}</span> : null}
      </button>
    </Tooltip>
  );
});

export function Divider() {
  return <span className="studio-divider" role="separator" aria-orientation="vertical" />;
}
