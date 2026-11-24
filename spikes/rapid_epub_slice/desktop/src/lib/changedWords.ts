/**
 * How many words differ between two texts: the words of the original that were replaced or removed, or the words that
 * were added, whichever is more, in each stretch that changed. Equal texts give 0. This is the count the variant
 * shows as its "changes" (clicks while cycling candidates never count twice). The engine has the same rule
 * (`changed_word_count` in `text_ops.py`); the mock engine uses this file.
 */
const WORD = /[\p{L}\p{N}\p{M}]+(?:['’-][\p{L}\p{N}\p{M}]+)*/gu;

function words(text: string): string[] {
  return Array.from(text.matchAll(WORD), (m) => m[0]);
}

export function changedWordCount(original: string, current: string): number {
  if (original === current) return 0;
  let a = words(original);
  let b = words(current);
  if (a.length === b.length) {
    let differing = 0;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) differing += 1;
    if (differing > 0) return differing;
  }
  let lo = 0;
  while (lo < a.length && lo < b.length && a[lo] === b[lo]) lo += 1;
  let hi = 0;
  while (hi < a.length - lo && hi < b.length - lo && a[a.length - 1 - hi] === b[b.length - 1 - hi])
    hi += 1;
  a = a.slice(lo, a.length - hi);
  b = b.slice(lo, b.length - hi);
  if (a.length * b.length > 4_000_000) return Math.max(a.length, b.length);
  // The longest common subsequence of what is left; each stretch between common words costs the longer of its two sides.
  const w = b.length + 1;
  const table = new Int32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      table[i * w + j] =
        a[i] === b[j]
          ? table[(i + 1) * w + j + 1]! + 1
          : Math.max(table[(i + 1) * w + j]!, table[i * w + j + 1]!);
  let total = 0;
  let i = 0;
  let j = 0;
  let gapA = 0;
  let gapB = 0;
  const close = () => {
    total += Math.max(gapA, gapB);
    gapA = 0;
    gapB = 0;
  };
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      close();
      i += 1;
      j += 1;
    } else if (
      j >= b.length ||
      (i < a.length && table[(i + 1) * w + j]! >= table[i * w + j + 1]!)
    ) {
      gapA += 1;
      i += 1;
    } else {
      gapB += 1;
      j += 1;
    }
  }
  close();
  return total;
}
