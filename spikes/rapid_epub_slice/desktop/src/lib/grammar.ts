/**
 * Small English grammar helpers for swaps: a/an before the swapped word, and singular/plural agreement.
 *
 * Rule-based and deterministic: a swap never invents text, it only keeps the words around it grammatical. The engine
 * has the same rules (`wisp_slice/v2/grammar.py`) and the mock engine uses this file; both test the same table of
 * cases, so change them together.
 */

// "an" before a consonant letter that is said with a vowel sound, and "a" before a vowel letter that is not.
const AN_PREFIXES = ['hour', 'honest', 'honor', 'honour', 'heir'];
const A_PREFIXES = ['uni', 'use', 'usu', 'uti', 'uto', 'uku', 'eu', 'ubiq', 'ewe', 'ura'];
const A_WORDS = /^(one|once)(?![a-z])/;
// "uni" words that begin with a vowel sound after all: uninformed, unimportant, unidentified.
const UNI_AN = /^uni[nmd]/;
// Letters whose names begin with a vowel sound, for acronyms (an FBI, an MP).
const VOWEL_LETTER_NAMES = new Set('AEFHILMNORSX');

const SINGULAR_S = new Set([
  'gas',
  'atlas',
  'bias',
  'canvas',
  'lens',
  'news',
  'series',
  'species',
  'chaos',
  'cosmos',
  'ethos',
  'pathos',
  'bus',
  'plus',
  'minus',
  'thus',
  'this',
  'his',
  'its',
  'yes',
  'was',
  'has',
  'does',
  'always',
  'perhaps',
  'sometimes',
  'across',
  'afterwards',
  'towards',
  'upwards',
  'whereas',
  'iris',
  'tennis',
  'physics',
  'mathematics',
  'politics',
  'ethics',
  'athletics',
  'alias',
  'virus',
  'campus',
  'bonus',
]);
const IRREGULAR_PLURALS = new Set([
  'men',
  'women',
  'children',
  'people',
  'feet',
  'teeth',
  'geese',
  'mice',
  'lice',
  'oxen',
  'dice',
]);

const ARTICLE_BEFORE = /(?<![\w'’-])(a|an)(\s+)$/i;

/** True when `word` is said with a vowel sound, so it follows "an". */
export function takesAn(word: string): boolean {
  const w = word.replace(/^[^A-Za-z]+/, '');
  if (!w) return false;
  if (w.length > 1 && /^[A-Z]+$/.test(w)) return VOWEL_LETTER_NAMES.has(w[0]!); // an acronym, read letter by letter
  const low = w.toLowerCase();
  if (low.length > 1 && low[1] === '-') return VOWEL_LETTER_NAMES.has(low[0]!.toUpperCase()); // x-ray, e-mail
  if (AN_PREFIXES.some((p) => low.startsWith(p))) return true;
  if (UNI_AN.test(low)) return true;
  if (A_PREFIXES.some((p) => low.startsWith(p)) || A_WORDS.test(low)) return false;
  return 'aeiou'.includes(low[0]!);
}

/** The article ("a" or "an") that fits `word`, in the same capitals as `current`. */
export function articleFor(word: string, current: string): string {
  const art = takesAn(word) ? 'an' : 'a';
  if (current.length > 1 && current === current.toUpperCase()) return art.toUpperCase();
  if (current[0] !== current[0]!.toLowerCase()) return art[0]!.toUpperCase() + art.slice(1);
  return art;
}

/**
 * The article right before the word at `wordStart`, when it must change for `newWord`: its span and the article to
 * write. Null when there is no article right before the word, or it already fits.
 */
export function articleFix(
  text: string,
  wordStart: number,
  newWord: string,
): { start: number; end: number; article: string } | null {
  const m = ARTICLE_BEFORE.exec(text.slice(0, wordStart));
  if (!m) return null;
  const current = m[1]!;
  const article = articleFor(newWord, current);
  if (article === current) return null;
  const start = m.index + m[0].indexOf(current);
  return { start, end: start + current.length, article };
}

export function isPlural(word: string): boolean {
  const low = word.toLowerCase().replace(/^['’]+|['’]+$/g, '');
  if (IRREGULAR_PLURALS.has(low)) return true;
  if (low.length < 3 || !low.endsWith('s') || SINGULAR_S.has(low)) return false;
  return !/(ss|us|is|ous|'s|’s)$/.test(low);
}

/** The candidates that agree in number with `original` (nouns only). Everything when none of them do. */
export function sameNumber<T extends { form: string }>(
  forms: readonly T[],
  original: string,
  pos: string,
): T[] {
  if (pos !== 'NOUN') return [...forms];
  const plural = isPlural(original);
  const same = forms.filter((f) => isPlural(f.form) === plural);
  return same.length ? same : [...forms];
}

/** The word a swap is about: all of an ordinary swap's text, the last word when an article came with it. */
export function lastWord(text: string): string {
  const parts = text.trim().split(/\s+/);
  return text.trim() === '' ? text : parts[parts.length - 1]!;
}

/** The first characters of a change's text that belong to an article ahead of the word, or 0 for a plain swap. */
export function leadLength(text: string): number {
  return text.length - lastWord(text).length;
}
