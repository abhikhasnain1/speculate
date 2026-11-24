import type { BuildOptions, Database, EstimateOut } from '../../api/types';

/** Build options (3D): neither is ever the default. Pure rules shared by the embed sheet, the rebuild sheet and the lists. */
export const NO_OPTIONS: BuildOptions = { hide_names: false, clustering: false };

/** What a database was built with (an older engine sends nothing: neither). */
export function buildOptions(d: Pick<Database, 'options'> | undefined): BuildOptions {
  return { ...NO_OPTIONS, ...(d?.options ?? {}) };
}
export function anyOption(o: BuildOptions): boolean {
  return o.hide_names || o.clustering;
}
export function sameOptions(a: BuildOptions, b: BuildOptions): boolean {
  return a.hide_names === b.hide_names && a.clustering === b.clustering;
}

/** Short names for badges, in a fixed order. */
export function optionLabels(o: BuildOptions): string[] {
  return [
    ...(o.hide_names ? ['Names hidden'] : []),
    ...(o.clustering ? ['Clustering vectors'] : []),
  ];
}
/**
 * One compact badge for a list row, whose badge column is narrow: the option itself when there is one, a count when
 * there are two (the title names both).
 */
export function optionBadge(o: BuildOptions): { label: string; title: string } | null {
  const labels = optionLabels(o);
  if (labels.length === 0) return null;
  const title = `Build options: ${labels.join(' · ')}`;
  if (labels.length === 1) return { label: o.hide_names ? 'Names hidden' : 'Clustering', title };
  return { label: `${labels.length} build options`, title };
}
export function optionsSummary(o: BuildOptions): string {
  const labels = optionLabels(o);
  return labels.length ? labels.join(' · ') : 'Standard';
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} bytes`;
  const units = ['KB', 'MB', 'GB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

/**
 * The review step's honest cost line for the options chosen: the clustering set is a second embedding of every
 * passage, so it doubles the time and the vector disk. Naming hiding adds a quick pass of its own.
 */
export function describeCost(e: EstimateOut | undefined, o: BuildOptions): string | null {
  if (!anyOption(o)) return null;
  const parts: string[] = [];
  if (o.clustering)
    parts.push(
      'Embedding takes about twice as long, because every passage is embedded a second time',
    );
  if (o.hide_names) parts.push('Names are found first, which adds a little time');
  const size =
    e?.vector_bytes != null ? ` The vectors will take about ${formatBytes(e.vector_bytes)}.` : '';
  return `${parts.join('. ')}.${size}`;
}

/** Which vector sets a rebuild embeds again. The passages themselves (and so saved groups) never change. */
export function rebuildWork(
  from: BuildOptions,
  to: BuildOptions,
): { search: boolean; clustering: boolean } {
  const namesChanged = from.hide_names !== to.hide_names;
  return { search: namesChanged, clustering: to.clustering && (namesChanged || !from.clustering) };
}

export function describeRebuild(
  db: Pick<Database, 'chunk_count' | 'dimension'>,
  from: BuildOptions,
  to: BuildOptions,
): { sentences: string[]; passes: number; vectorBytes: number } {
  const work = rebuildWork(from, to);
  const passes = (work.search ? 1 : 0) + (work.clustering ? 1 : 0);
  const vectorBytes = db.chunk_count * db.dimension * 4 * (to.clustering ? 2 : 1);
  const sentences: string[] = [];
  if (sameOptions(from, to)) sentences.push('Nothing to change: choose different options first.');
  else if (passes === 0)
    sentences.push(
      'Nothing is embedded again. The clustering vectors are removed and the map is arranged from the search vectors.',
    );
  else if (work.search && work.clustering)
    sentences.push(
      'Every passage is embedded again, twice: for searches and for the clustering vectors. That takes about as long as the first build.',
    );
  else if (work.search) sentences.push('Every passage is embedded again, for searches.');
  else
    sentences.push(
      'The search vectors are kept. Every passage is embedded once more, for the clustering vectors.',
    );
  if (passes > 0)
    sentences.push('The map and its regions are arranged again afterwards, which takes a moment.');
  sentences.push(
    'Passages and saved groups stay exactly as they are. If the rebuild fails or is cancelled, nothing changes.',
  );
  return { sentences, passes, vectorBytes };
}
