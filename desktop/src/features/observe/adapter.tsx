import type { ReactNode } from 'react';
import { ScreenFrame as ShellFrame } from '../../shell';
import type { Command, HeaderSpec } from '../../ui';

/** Observe's screen frame: the shell's ScreenFrame (header, commands, window title) around Observe's own body. */
export function ScreenFrame({
  header,
  commands,
  plain,
  children,
}: {
  header: HeaderSpec;
  commands?: readonly Command[];
  /** No padding or fixed minimum height: for the chooser, whose library fills the screen. */
  plain?: boolean;
  children: ReactNode;
}) {
  return (
    <ShellFrame header={header} commands={commands} documentName="Observe">
      <div className={plain ? 'sp-obs-plain' : 'sp-obs'} data-testid="observe-screen">
        {children}
      </div>
    </ShellFrame>
  );
}

/** Where "Open in Compose" goes. Compose starts a text from a saved group. */
export function composeHref(groupId: string): string {
  return `/compose/new?group_id=${encodeURIComponent(groupId)}`;
}
