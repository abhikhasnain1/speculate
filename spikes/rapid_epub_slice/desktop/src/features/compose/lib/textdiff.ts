/** One contiguous replacement turning `a` into `b`: [start, endA) in `a` becomes `replacement`. */
export interface TextDiff {
  start: number;
  endA: number;
  replacement: string;
}

/** Common-prefix / common-suffix diff. Returns null when the strings are equal. */
export function diffText(a: string, b: string): TextDiff | null {
  if (a === b) return null;
  const n1 = a.length;
  const n2 = b.length;
  let p = 0;
  while (p < n1 && p < n2 && a.charCodeAt(p) === b.charCodeAt(p)) p++;
  let s = 0;
  while (s < n1 - p && s < n2 - p && a.charCodeAt(n1 - 1 - s) === b.charCodeAt(n2 - 1 - s)) s++;
  return { start: p, endA: n1 - s, replacement: b.slice(p, n2 - s) };
}

/**
 * The editor's paragraphs are joined with "\n", while the engine's text may hold "\r\n" or "\r". Normalises line
 * breaks and returns `map`, where map[i] is the engine offset of normalised offset i (length + 1 entries).
 */
export function normaliseBreaks(text: string): { norm: string; map: number[] | null } {
  if (!text.includes('\r')) return { norm: text, map: null };
  let norm = '';
  const map: number[] = [];
  let i = 0;
  while (i < text.length) {
    map.push(i);
    const c = text[i];
    if (c === '\r' && text[i + 1] === '\n') {
      norm += '\n';
      i += 2;
    } else if (c === '\r') {
      norm += '\n';
      i += 1;
    } else {
      norm += c;
      i += 1;
    }
  }
  map.push(text.length);
  return { norm, map };
}

/** Diff of the editor's text against the engine's text, in the engine's own offsets. */
export function diffAgainstEngine(engineText: string, editorText: string): TextDiff | null {
  const { norm, map } = normaliseBreaks(engineText);
  const d = diffText(norm, editorText);
  if (!d) return null;
  return map
    ? { start: map[d.start] as number, endA: map[d.endA] as number, replacement: d.replacement }
    : d;
}
