/** Small formatting helpers shared by the library screens. */

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

/** A count for a screen header: a neutral placeholder until the data has arrived, never a false "0 sources". */
export function countText(loading: boolean, n: number, one: string, many = `${one}s`): string {
  return loading ? 'Loading…' : plural(n, one, many);
}

/**
 * A screen header's subtitle: "3 texts" plus the rest of the sentence, or just "Loading…" until the data is here.
 * Pass `shown` (what the list shows after search and filters) to get "4 of 36 texts" when it is fewer than all.
 */
export function listSubtitle(
  loading: boolean,
  n: number,
  one: string,
  tail = '',
  shown: number = n,
): string {
  if (loading) return 'Loading…';
  return shown === n ? `${plural(n, one)}${tail}` : `${shown} of ${plural(n, one)}${tail}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024)).toLocaleString('en-US')} KB`;
}

export function fileName(path: string): string {
  const parts = path.split(/[/\\]/);
  return parts[parts.length - 1] || path;
}

export function folderOf(path: string): string {
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return i > 0 ? path.slice(0, i) : path;
}

/** "3 minutes ago", "yesterday", or a short date once it is older than a month. */
export function relativeTime(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return m === 1 ? 'a minute ago' : `${m} minutes ago`;
  const h = Math.round(m / 60);
  if (h < 24) return h === 1 ? 'an hour ago' : `${h} hours ago`;
  const d = Math.round(h / 24);
  if (d === 1) return 'yesterday';
  if (d < 31) return `${d} days ago`;
  return new Date(t).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function splitAuthors(text: string): string[] {
  return text
    .split(/[,;]/)
    .map((a) => a.trim())
    .filter(Boolean);
}

export function compareText(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
}
