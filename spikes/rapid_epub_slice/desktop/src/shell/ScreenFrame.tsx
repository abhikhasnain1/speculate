import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { PageHeader, cx } from '../ui';
import type { Command, HeaderSpec } from '../ui';
import { useCommands } from './commands';
import { shellStore } from './shellState';

export interface ScreenFrameProps {
  /** The screen's header as data. Rendered with the one shared PageHeader. Omit for a headerless screen. */
  header?: HeaderSpec;
  /** Studio chrome: the rail becomes hideable (Ctrl+\) and Focus mode is available. */
  studio?: boolean;
  /** Commands that exist while this screen is mounted (palette, shortcut sheet, global shortcuts). */
  commands?: readonly Command[];
  /** Name of what is open, for the window title ("<document> — <space> · Speculate"). Defaults to the header title. */
  documentName?: string;
  className?: string;
  children?: ReactNode;
}

/** Wrap every screen's content in this. It renders the shared header and wires studio mode, commands and the title. */
export function ScreenFrame({
  header,
  studio = false,
  commands,
  documentName,
  className,
  children,
}: ScreenFrameProps) {
  useCommands(commands);
  const focus = shellStore.use((s) => s.focus);
  const doc = documentName ?? header?.title ?? null;
  // Studio chrome is tied to the screen's lifetime; the document name is not, or renaming would drop Focus mode.
  useEffect(() => {
    shellStore.set({ studio });
    return () => shellStore.set({ studio: false, focus: false, railHidden: false });
  }, [studio]);
  useEffect(() => {
    shellStore.set({ documentName: doc });
    return () => shellStore.set({ documentName: null });
  }, [doc]);
  const showHeader = header && !(studio && focus);
  return (
    <div
      className={cx('sp-screen', studio && 'sp-screen--studio', className)}
      data-studio={studio || undefined}
    >
      {showHeader ? <PageHeader spec={header} studio={studio} /> : null}
      <div className="sp-screen__body">{children}</div>
    </div>
  );
}

/** Focus mode for studio screens: `[focus, setFocus]`. */
export function useFocusMode(): readonly [boolean, (on: boolean) => void] {
  const focus = shellStore.use((s) => s.focus);
  return [
    focus,
    (on) => shellStore.set({ focus: on, ...(on ? {} : { railHidden: false }) }),
  ] as const;
}
