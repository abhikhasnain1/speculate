// Debounced saves: 800 ms after the last change the pages go to the engine through PATCH with the revision. A stale
// revision stops saving and says so (conflict) instead of overwriting someone else's work.
import { useEffect } from 'react';
import { isRevisionConflict, unwrap } from '../../compose/deps';
import { useZineEndpoints } from '../api';
import type { PatchZineV2, useZineEndpoints as UseEp } from '../api';
import { useDoc } from '../store';

type Endpoints = ReturnType<typeof UseEp>;
let current: { ep: Endpoints } | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let inflight: Promise<void> | null = null;
let mounts = 0;
export const SAVE_DEBOUNCE_MS = 800;

async function run(): Promise<void> {
  const ep = current?.ep;
  if (!ep) return;
  const s = useDoc.getState();
  if (!s.zine || s.version === s.savedVersion) {
    if (s.saveState === 'dirty' || s.saveState === 'saving') s.setSave('saved');
    return;
  }
  if (s.saveState === 'conflict') return;
  const sentVersion = s.version;
  s.setSave('saving');
  const body: PatchZineV2 = { expected_revision: s.zine.revision, pages: s.pages };
  try {
    const z = unwrap(await ep.patch(s.zine.id, body)).zine;
    useDoc.setState({ savedVersion: sentVersion });
    const now = useDoc.getState();
    now.setMeta({ revision: z.revision, page_count: z.page_count, updated_at: z.updated_at });
    if (now.version !== sentVersion) {
      useDoc.getState().setSave('dirty');
      schedule();
    } else useDoc.getState().setSave('saved');
  } catch (e) {
    if (isRevisionConflict(e))
      useDoc.getState().setSave('conflict', 'This zine was changed somewhere else.');
    else useDoc.getState().setSave('error', e instanceof Error ? e.message : 'Could not save.');
  }
}

function schedule(): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void flushSave();
  }, SAVE_DEBOUNCE_MS);
}

/** Save now (before export, riso changes, leaving the studio). */
export async function flushSave(): Promise<void> {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (inflight) await inflight;
  inflight = run().finally(() => {
    inflight = null;
  });
  await inflight;
}

export function markSaved(): void {
  useDoc.getState().markSaved();
}

/** Conflict way out 1: drop what is on screen and take the engine's copy. */
export async function reloadLatest(ep: Endpoints, id: string): Promise<void> {
  const z = unwrap(await ep.get(id)).zine;
  useDoc.getState().load(z);
}

/**
 * Conflict way out 2: keep the pages on screen. The engine's newest revision is fetched and the local pages are saved
 * on top of it as a new revision (the engine's title and settings are kept). Autosave carries on afterwards.
 */
export async function keepMine(ep: Endpoints, id: string): Promise<void> {
  const latest = unwrap(await ep.get(id)).zine;
  const { pages, ...meta } = latest;
  void pages; // the engine's pages are what the local ones replace
  useDoc.setState((s) => ({
    zine: s.zine ? { ...s.zine, ...meta } : s.zine,
    version: s.version + 1,
    saveState: 'dirty',
    saveError: null,
  }));
  await flushSave();
}

export function useAutosave(): void {
  const ep = useZineEndpoints();
  useEffect(() => {
    mounts += 1;
    current = { ep };
    // A zine that is still unsaved when the studio opens again (the last save failed) is retried.
    const open = useDoc.getState();
    if (open.zine && open.version !== open.savedVersion && open.saveState !== 'conflict')
      schedule();
    const unsub = useDoc.subscribe((s, prev) => {
      if (s.version !== prev.version && s.saveState !== 'conflict') schedule();
    });
    const beforeUnload = () => void flushSave();
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      unsub();
      window.removeEventListener('beforeunload', beforeUnload);
      mounts -= 1;
      void flushSave().finally(() => {
        // React strict mode unmounts and remounts straight away: only let go when nobody is mounted.
        if (mounts !== 0) return;
        current = null;
        // Everything is on the engine: forget the copy so the next visit starts from the engine's. A copy that could
        // not be saved stays, so the work is not lost.
        const s = useDoc.getState();
        if (s.saveState === 'saved' && s.version === s.savedVersion) s.reset();
      });
    };
  }, [ep]);
}
