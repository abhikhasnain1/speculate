import type { Token } from '../deps';

/** Index of the token containing character offset `pos` (tokens are sorted and gap-free), or -1. */
export function tokenIndexAt(tokens: readonly Token[], pos: number): number {
  let lo = 0;
  let hi = tokens.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const t = tokens[mid] as Token;
    if (pos < t.char_start) hi = mid - 1;
    else if (pos >= t.char_end) lo = mid + 1;
    else return mid;
  }
  return -1;
}

/** Index of the token starting exactly at `cs`, or -1. */
export function tokenIndexStarting(tokens: readonly Token[], cs: number): number {
  const i = tokenIndexAt(tokens, cs);
  return i !== -1 && (tokens[i] as Token).char_start === cs ? i : -1;
}

/**
 * After a swap or undo that replaced [cs, ce) with `after`: the changed word keeps its slot, every later token shifts.
 * Mutates in place (a 30,000-word text has ~60,000 tokens; copying them per swap would cost frames) and returns the
 * same array. Callers bump a version counter when they need React to notice.
 */
export function patchTokens(tokens: Token[], cs: number, ce: number, after: string): Token[] {
  const delta = after.length - (ce - cs);
  let i = tokenIndexStarting(tokens, cs);
  if (i === -1) return tokens;
  const t = tokens[i] as Token;
  if (t.char_end === ce) {
    t.text = after;
    delete t.lemma; // the engine's lemma was for the old word
    t.char_end = cs + after.length;
    i += 1;
  }
  if (delta !== 0) {
    for (; i < tokens.length; i++) {
      const u = tokens[i] as Token;
      u.char_start += delta;
      u.char_end += delta;
    }
  }
  return tokens;
}

/** Word tokens in reading order, for keyboard navigation between words. */
export function nextWordIndex(tokens: readonly Token[], from: number, dir: 1 | -1): number {
  for (let i = from + dir; i >= 0 && i < tokens.length; i += dir) {
    if ((tokens[i] as Token).is_word) return i;
  }
  return -1;
}

export function firstWordIndexAtOrAfter(tokens: readonly Token[], pos: number): number {
  let i = tokenIndexAt(tokens, pos);
  if (i === -1) i = 0;
  for (; i < tokens.length; i++) if ((tokens[i] as Token).is_word) return i;
  return -1;
}
