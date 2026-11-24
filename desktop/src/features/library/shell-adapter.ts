// The seam between the library screens and the S3 shell (see src/shell/README.md): the screens import the shell's
// ScreenFrame, active project, events and job tracking from here, so a change to the shell touches one file.
import { useEffect, useRef } from 'react';
import { navigate, useRoute } from '../../app/router';

export { ScreenFrame, useActiveProject, useShellEvent, trackJob, useCommands } from '../../shell';
export type { ActiveProject } from '../../shell';

/** The native file picker. It always offers "All files" too, so a file the filter does not know stays reachable. */
export async function pickFiles(
  title: string,
  extensions: string[],
  multiple = true,
): Promise<string[]> {
  if (!window.speculate) return [];
  return window.speculate.openFiles({
    title,
    multiple,
    filters: [
      { name: 'Texts', extensions },
      { name: 'All files', extensions: ['*'] },
    ],
  });
}
export async function pickFolder(title: string): Promise<string[]> {
  if (!window.speculate) return [];
  return window.speculate.openFiles({ title, directory: true, multiple: false });
}
export function revealPath(path: string): void {
  void window.speculate?.showInFolder(path);
}
export const canReveal = (): boolean => Boolean(window.speculate);

export const SOURCE_EXTENSIONS = ['txt', 'epub', 'pdf', 'docx', 'md', 'markdown'];
/** What a new text can start from: TXT, Markdown and Word poems, and (as before) EPUB and text PDFs. */
export const TEXT_EXTENSIONS = ['txt', 'md', 'markdown', 'docx', 'epub', 'pdf'];

/**
 * `?import=1`, `?new=1`: the shell navigates here to start an action (palette, rail, Projects page). Runs the action
 * once per arrival and removes the parameter, so reloading or going back does not repeat it.
 */
export function useRouteAction(param: 'import' | 'new', basePath: string, run: () => void): void {
  const value = useRoute().query.get(param);
  const ran = useRef<string | null>(null);
  useEffect(() => {
    if (!value) {
      ran.current = null;
      return;
    }
    if (ran.current === value) return;
    ran.current = value;
    run();
    navigate(basePath);
    // run is stable enough: it only opens a sheet
  }, [value, basePath]);
}
