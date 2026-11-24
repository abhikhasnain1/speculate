import { create } from 'zustand';
import type { Chunking } from '../../api/types';

export interface PassagePreviewSeed {
  /** The sources that can be looked at; the first one is shown. */
  sourceIds: string[];
  /** The passage size to start from. */
  chunking?: Chunking;
  /** The embedding model, so the preview cuts overlong passages as it will. */
  model?: string;
  /** The passage size is fixed (a database that is being added to): the size switch is off. */
  lockChunking?: boolean;
  /** The label of the confirming button. */
  confirmLabel?: string;
  /** Called after what the sources leave out has been saved, with the passage size that was chosen. */
  onApply?: (result: { chunking: Chunking; changedSourceIds: string[] }) => void;
}

interface PassagePreviewStore {
  seed: PassagePreviewSeed | null;
  open: (seed: PassagePreviewSeed) => void;
  close: () => void;
}
export const usePassagePreviewStore = create<PassagePreviewStore>((set) => ({
  seed: null,
  open: (seed) => set({ seed }),
  close: () => set({ seed: null }),
}));

/** Opens the passage preview (needs a <PassagePreviewHost/> mounted). */
export function openPassagePreview(seed: PassagePreviewSeed): void {
  usePassagePreviewStore.getState().open(seed);
}
