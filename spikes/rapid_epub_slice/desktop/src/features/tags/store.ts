import { create } from 'zustand';

interface TagManagerStore {
  open: boolean;
  setOpen: (open: boolean) => void;
}
export const useTagManagerStore = create<TagManagerStore>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));

/** Opens the tag manager sheet (needs a <TagManagerHost/> or <TagManagerSheet/> mounted). */
export function openTagManager(): void {
  useTagManagerStore.getState().setOpen(true);
}
