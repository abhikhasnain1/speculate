import type { CompareCellIn, CompareOut, Hit, MustContain, QuerySpec } from '../../../api/types';

export const MAX_CELLS = 9;

/** One compare cell as the user configured it: a saved group, or a database + query + N. */
export type CellConfig =
  | { kind: 'group'; group_id: string }
  | {
      kind: 'query';
      db_id: string;
      spec: QuerySpec;
      top_n: number;
      per_source: boolean;
      /** Spread out: near-duplicates are pushed down. Absent means off. */
      diversify?: boolean;
      /** The sources the Filters panel left in (absent: no filter). */
      only_sources?: string[];
      /** The word or phrase every passage must contain (absent: none). */
      must_contain?: MustContain;
    };

export function payloadOf(c: CellConfig): CompareCellIn {
  if (c.kind === 'group') return { group_id: c.group_id };
  return {
    db_id: c.db_id,
    query: c.spec,
    top_n: c.top_n,
    per_source: c.per_source,
    ...(c.diversify ? { diversify: true } : {}),
    ...(c.only_sources ? { only_sources: c.only_sources } : {}),
    ...(c.must_contain ? { must_contain: c.must_contain } : {}),
  };
}

export function letter(i: number): string {
  return String.fromCharCode(65 + i);
}

export interface SharedInfo {
  slot: number;
  count: number;
  /** Indexes of every cell that holds the passage. */
  cells: number[];
}

/** Two cells with the same key return the same passages, so the second adds nothing. */
export function cellKey(c: CellConfig): string {
  if (c.kind === 'group') return `group:${c.group_id}`;
  return `query:${c.db_id}|${JSON.stringify(c.spec)}|${c.top_n}|${c.per_source}${c.diversify ? '|spread' : ''}${c.only_sources ? `|only:${c.only_sources.join(',')}` : ''}${c.must_contain ? `|must:${c.must_contain.mode}:${c.must_contain.text}` : ''}`;
}

/** Index of an equal cell in `cells`, or -1. */
export function indexOfDuplicate(cells: readonly { cfg: CellConfig }[], cfg: CellConfig): number {
  const key = cellKey(cfg);
  return cells.findIndex((c) => cellKey(c.cfg) === key);
}

/** Chunk ids present in 2+ cells get a palette slot and a count. */
export function computeShared(
  cells: readonly { results: readonly Hit[] }[],
): Map<string, SharedInfo> {
  const where = new Map<string, number[]>();
  cells.forEach((c, i) => {
    const seen = new Set<string>();
    for (const h of c.results)
      if (!seen.has(h.chunk_id)) {
        seen.add(h.chunk_id);
        const list = where.get(h.chunk_id) ?? [];
        list.push(i);
        where.set(h.chunk_id, list);
      }
  });
  const out = new Map<string, SharedInfo>();
  let slot = 0;
  for (const c of cells)
    for (const h of c.results) {
      const at = where.get(h.chunk_id) ?? [];
      if (at.length >= 2 && !out.has(h.chunk_id))
        out.set(h.chunk_id, { slot: slot++, count: at.length, cells: at });
    }
  return out;
}

export function jaccardAt(
  overlap: CompareOut['overlap'] | undefined,
  a: number,
  b: number,
): number {
  return overlap?.matrix?.[a]?.[b]?.jaccard ?? 0;
}

/** Plain-language reading of a Jaccard value. */
export function overlapWord(j: number): string {
  if (j >= 0.999) return 'the same passages';
  if (j >= 0.7) return 'mostly the same passages';
  if (j >= 0.4) return 'a good share of their passages';
  if (j > 0) return 'only a few passages';
  return 'no passages';
}

/** One sentence for the tooltip of a matrix cell. */
export function explainPair(
  a: string,
  b: string,
  shared: number,
  union: number,
  j: number,
): string {
  return `${a} and ${b} have ${shared} passage${shared === 1 ? '' : 's'} in common out of ${union} different passages in total (Jaccard ${j.toFixed(2)}): ${overlapWord(j)}.`;
}

/** Sentences for the summary row under the matrix: the closest pair, the furthest pair, and a whole-grid verdict. */
export function summarise(out: Pick<CompareOut, 'cells' | 'overlap'> | undefined): string[] {
  if (!out || out.cells.length < 2) return [];
  const n = out.cells.length;
  const pairs: { a: number; b: number; j: number; shared: number; union: number }[] = [];
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++) {
      const e = out.overlap.matrix[a]?.[b];
      const sa = new Set(out.cells[a]!.results.map((r) => r.chunk_id));
      const sb = new Set(out.cells[b]!.results.map((r) => r.chunk_id));
      const union = new Set([...sa, ...sb]).size;
      pairs.push({ a, b, j: e?.jaccard ?? 0, shared: e?.count ?? 0, union });
    }
  if (pairs.length === 0) return [];
  const sorted = [...pairs].sort((x, y) => y.j - x.j || x.a - y.a || x.b - y.b);
  const best = sorted[0]!;
  const worst = sorted[sorted.length - 1]!;
  const sentence = (p: (typeof pairs)[number]) =>
    `${letter(p.a)} and ${letter(p.b)} share ${p.shared} of ${p.union} passages (Jaccard ${p.j.toFixed(2)}): ${overlapWord(p.j)} in common.`;
  if (pairs.every((p) => p.j >= 0.999)) return [`All ${n} cells return the same passages.`];
  if (pairs.every((p) => p.j === 0)) return [`No two cells share a passage.`];
  const lines = [`Closest: ${sentence(best)}`];
  if (pairs.length > 1 && (worst.a !== best.a || worst.b !== best.b))
    lines.push(`Furthest apart: ${sentence(worst)}`);
  return lines;
}
