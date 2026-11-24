import type { CandidateItem } from '../deps';

/** The candidates that match what was typed, in the engine's order (best first). A word matches by its form or lemma. */
export function filterCandidates(items: readonly CandidateItem[], text: string): CandidateItem[] {
  const q = text.trim().toLowerCase();
  if (!q) return [...items];
  return items.filter((c) => c.form.toLowerCase().includes(q) || c.lemma.toLowerCase().includes(q));
}
