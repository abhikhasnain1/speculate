import { create } from 'zustand';

export interface EmbedSeed {
  subject?: 'sources' | 'collection';
  sourceIds?: string[];
  collectionId?: string;
  /** Add to this database (sources databases only). */
  existingDbId?: string;
  /** Start at step 1 so the user chooses what to embed. */
  allowPick?: boolean;
}

interface EmbedStore {
  seed: EmbedSeed | null;
  open: (seed: EmbedSeed) => void;
  close: () => void;
}
export const useEmbedStore = create<EmbedStore>((set) => ({
  seed: null,
  open: (seed) => set({ seed }),
  close: () => set({ seed: null }),
}));

/** Opens the embed sheet (needs an <EmbedHost/> mounted). */
export function openEmbed(seed: EmbedSeed = { allowPick: true }): void {
  useEmbedStore.getState().open(seed);
}
