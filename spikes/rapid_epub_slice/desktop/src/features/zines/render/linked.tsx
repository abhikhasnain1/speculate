// Frames that point at other frames (a Context frame at its composition) find them here. Whoever draws pages for a whole
// zine (the studio, print, thumbnails) provides all its pages; a page drawn alone still sees its own frames.
import { createContext, useContext } from 'react';
import type { Page } from '../model';
import { findComposition } from '../contextLinks';

export const PagesContext = createContext<readonly Page[] | null>(null);

export function useLinkedComposition(id: string | null) {
  const pages = useContext(PagesContext);
  return id && pages ? findComposition(pages, id) : null;
}
