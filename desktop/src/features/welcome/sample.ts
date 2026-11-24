import { useEffect, useState } from 'react';

/** Where the Welcome card learns the sample's path: the desktop app asks the main process; a test page can set it. */
export type SampleState =
  | { status: 'checking'; path: null }
  | { status: 'missing'; path: null }
  | { status: 'ready'; path: string };

interface SampleHook {
  __samplePath?: string | null;
}

export function useSampleArchive(): SampleState {
  const [state, setState] = useState<SampleState>({ status: 'checking', path: null });
  useEffect(() => {
    let live = true;
    const hook = (window as unknown as SampleHook).__samplePath;
    const ask =
      hook !== undefined
        ? Promise.resolve(hook)
        : (window.speculate?.samplePath?.() ?? Promise.resolve<string | null>(null));
    ask
      .then(
        (p) =>
          live && setState(p ? { status: 'ready', path: p } : { status: 'missing', path: null }),
      )
      .catch(() => live && setState({ status: 'missing', path: null }));
    return () => {
      live = false;
    };
  }, []);
  return state;
}

/** What the sample card says about itself. Fixed text: the final archive is built to match it. */
export const SAMPLE_TITLE = 'What’s in a Sci-Fi Poem';
export const SAMPLE_FACTS = '21 books · 36 poems';
export const SAMPLE_PARTS = 'a map, poems, a zine';
export const IMPORT_FORMATS = 'EPUB, PDF, DOCX, TXT and MD files';
