import type { Metadata } from '../../api/types';

/** Anything with details to edit in bulk: a source text or an editable text. */
export interface Detailed {
  id: string;
  title: string;
  metadata: Metadata;
}

/**
 * Bulk metadata edit for the selected sources. The Filters charts group sources by these values, so the dialog helps
 * keep them consistent: it offers the keys and values already in use, and points out a value that only differs from an
 * existing one in case or punctuation ("U.K." for "UK").
 */

/** What to do to every selected source: set these fields (key to value), and take these away. */
export interface MetadataEdit {
  set: Readonly<Record<string, string>>;
  remove: readonly string[];
}

export const isEmptyEdit = (e: MetadataEdit): boolean =>
  Object.keys(e.set).length === 0 && e.remove.length === 0;

const norm = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');

/** Every metadata key in use, most used first, then alphabetical. */
export function knownKeys(sources: readonly Detailed[]): string[] {
  const n = new Map<string, number>();
  for (const s of sources)
    for (const k of Object.keys(s.metadata ?? {})) n.set(k, (n.get(k) ?? 0) + 1);
  return [...n.keys()].sort((a, b) => n.get(b)! - n.get(a)! || a.localeCompare(b));
}

/** The values in use for `key`, most used first, then alphabetical. */
export function knownValues(sources: readonly Detailed[], key: string): string[] {
  const n = new Map<string, number>();
  for (const s of sources) {
    const v = s.metadata?.[key];
    if (typeof v === 'string' && v.trim() !== '') n.set(v, (n.get(v) ?? 0) + 1);
  }
  return [...n.keys()].sort((a, b) => n.get(b)! - n.get(a)! || a.localeCompare(b));
}

/** The key already in use that `key` only differs from in case, spacing or punctuation, or undefined. */
export function similarKey(key: string, known: readonly string[]): string | undefined {
  const k = norm(key);
  return k === '' ? undefined : known.find((x) => x !== key && norm(x) === k);
}

/** The value in use that `value` only differs from in case, spacing or punctuation, or undefined. */
export function similarValue(value: string, known: readonly string[]): string | undefined {
  const v = norm(value);
  return v === '' || known.includes(value) ? undefined : known.find((x) => norm(x) === v);
}

/** The new metadata of every source the edit changes. A source the edit leaves as it is is not in the list. */
export function planBulkMetadata(
  selected: readonly Detailed[],
  edit: MetadataEdit,
): { id: string; metadata: Record<string, string> }[] {
  const out: { id: string; metadata: Record<string, string> }[] = [];
  for (const s of selected) {
    const next: Record<string, string> = { ...(s.metadata as Record<string, string>) };
    for (const k of edit.remove) delete next[k];
    for (const [k, v] of Object.entries(edit.set)) next[k] = v;
    if (JSON.stringify(sorted(next)) !== JSON.stringify(sorted(s.metadata ?? {})))
      out.push({ id: s.id, metadata: next });
  }
  return out;
}

const sorted = (o: Record<string, unknown>) =>
  Object.keys(o)
    .sort()
    .map((k) => [k, String(o[k])]);

/** One field of the selection: how many have it and what they hold. */
export interface FieldSummary {
  key: string;
  count: number;
  values: string[];
}

/** The keys on the selected sources, with how many sources carry each and the distinct values. */
export function summariseFields(selected: readonly Detailed[]): FieldSummary[] {
  const by = new Map<string, FieldSummary>();
  for (const s of selected)
    for (const [k, v] of Object.entries(s.metadata ?? {})) {
      const f = by.get(k) ?? { key: k, count: 0, values: [] };
      f.count += 1;
      if (!f.values.includes(String(v))) f.values.push(String(v));
      by.set(k, f);
    }
  return [...by.values()].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}
