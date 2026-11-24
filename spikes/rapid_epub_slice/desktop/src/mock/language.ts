// Mock behaviour for the Compose language tools (engine v2/language.py): word forms, lemmas, roles, keep-the-form and
// highlight-by-structure, with invented content only. The engine uses LemmInflect and spaCy; the mock uses a small
// hard-coded table of irregular words plus suffix rules, so mock mode shows every part of the feature (dictionary forms,
// rule-made forms, forms the passages have and forms they do not) without a language model.
import type { LexiconForm, WordForm } from '../api/types';

/** Irregular verbs: lemma -> [past tense, past participle]. The dictionary side of the mock. */
const IRREGULAR_VERBS: Record<string, [string, string]> = {
  see: ['saw', 'seen'],
  run: ['ran', 'run'],
  go: ['went', 'gone'],
  keep: ['kept', 'kept'],
  sleep: ['slept', 'slept'],
  hold: ['held', 'held'],
  break: ['broke', 'broken'],
  write: ['wrote', 'written'],
  sing: ['sang', 'sung'],
  take: ['took', 'taken'],
  come: ['came', 'come'],
  find: ['found', 'found'],
  know: ['knew', 'known'],
  give: ['gave', 'given'],
  fall: ['fell', 'fallen'],
  rise: ['rose', 'risen'],
  glow: ['glowed', 'glowed'],
};
const IRREGULAR_NOUNS: Record<string, string> = {
  child: 'children',
  man: 'men',
  woman: 'women',
  foot: 'feet',
  mouse: 'mice',
  tooth: 'teeth',
};
const DET = new Set(['the', 'a', 'an', 'this', 'that', 'every', 'each']);
const ADP = new Set([
  'above',
  'over',
  'under',
  'beneath',
  'through',
  'across',
  'between',
  'in',
  'on',
  'of',
  'to',
]);
const CCONJ = new Set(['and', 'or', 'but']);

/** A part of speech for structure matching, covering the little words the tagged table leaves out. */
export function mockPos(word: string, lexicon: Record<string, string>): string {
  const w = word.toLowerCase();
  return lexicon[w] ?? (DET.has(w) ? 'DET' : ADP.has(w) ? 'ADP' : CCONJ.has(w) ? 'CCONJ' : 'X');
}

const VOWELS = 'aeiou';
const isVowel = (c: string | undefined) => c !== undefined && VOWELS.includes(c);

function plural(noun: string): string {
  if (IRREGULAR_NOUNS[noun]) return IRREGULAR_NOUNS[noun]!;
  if (/(s|x|z|ch|sh)$/.test(noun)) return `${noun}es`;
  if (/[^aeiou]y$/.test(noun)) return `${noun.slice(0, -1)}ies`;
  return `${noun}s`;
}
function thirdPerson(verb: string): string {
  if (/(s|x|z|ch|sh|o)$/.test(verb)) return `${verb}es`;
  if (/[^aeiou]y$/.test(verb)) return `${verb.slice(0, -1)}ies`;
  return `${verb}s`;
}
/** A short word ending consonant-vowel-consonant doubles its last letter (stop -> stopped); the rest do not. */
function doubles(w: string): boolean {
  return (
    w.length <= 4 &&
    w.length >= 3 &&
    !isVowel(w[w.length - 1]) &&
    !'wxy'.includes(w[w.length - 1]!) &&
    isVowel(w[w.length - 2]) &&
    !isVowel(w[w.length - 3])
  );
}
function pastOf(verb: string): string {
  if (verb.endsWith('e')) return `${verb}d`;
  if (/[^aeiou]y$/.test(verb)) return `${verb.slice(0, -1)}ied`;
  return doubles(verb) ? `${verb}${verb.slice(-1)}ed` : `${verb}ed`;
}
function ingOf(verb: string): string {
  if (verb.endsWith('ie')) return `${verb.slice(0, -2)}ying`;
  if (verb.endsWith('e') && !verb.endsWith('ee') && verb.length > 2)
    return `${verb.slice(0, -1)}ing`;
  return doubles(verb) ? `${verb}${verb.slice(-1)}ing` : `${verb}ing`;
}

const TAG_LABELS: Record<string, string> = {
  VB: 'base form',
  VBZ: 'he/she/it form (-s)',
  VBD: 'past tense',
  VBN: 'past participle',
  VBG: '-ing form',
  NN: 'singular',
  NNS: 'plural',
  JJ: 'plain',
  JJR: 'comparative',
  JJS: 'superlative',
};
const TAG_DETAIL: Record<string, string> = {
  VB: 'base form',
  VBZ: 'present tense, third person',
  VBD: 'past tense',
  VBN: 'past participle',
  VBG: '-ing form',
  NN: 'singular',
  NNS: 'plural',
  JJR: 'comparative',
  JJS: 'superlative',
};
export const tagDetail = (tag: string): string | null => TAG_DETAIL[tag] ?? null;

export const POS_NAMES: Record<string, string> = {
  NOUN: 'noun',
  VERB: 'verb',
  ADJ: 'adjective',
  ADV: 'adverb',
  PROPN: 'proper noun',
  ADP: 'preposition',
  AUX: 'helper verb',
  CCONJ: 'conjunction',
  DET: 'determiner',
  X: 'word',
};
export const INFLECTABLE = new Set(['NOUN', 'VERB']);

/** Every inflection of a lemma, one entry per surface form. Words in the tables are "dictionary", the rest "rules". */
export function inflect(
  lemma: string,
  pos: string,
): Omit<WordForm, 'in_sources' | 'passages' | 'rank' | 'current' | 'original'>[] {
  if (!INFLECTABLE.has(pos) || !lemma) return [];
  const rows: [string, string][] = [];
  let made: 'dictionary' | 'rules' = 'rules';
  if (pos === 'NOUN') {
    made = IRREGULAR_NOUNS[lemma] ? 'dictionary' : 'rules';
    rows.push(['NN', lemma], ['NNS', plural(lemma)]);
  } else {
    const irr = IRREGULAR_VERBS[lemma];
    made = irr ? 'dictionary' : 'rules';
    rows.push(
      ['VB', lemma],
      ['VBZ', thirdPerson(lemma)],
      ['VBD', irr ? irr[0] : pastOf(lemma)],
      ['VBN', irr ? irr[1] : pastOf(lemma)],
      ['VBG', ingOf(lemma)],
    );
  }
  const by = new Map<string, { form: string; tags: string[] }>();
  for (const [tag, form] of rows) {
    const e = by.get(form) ?? { form, tags: [] };
    e.tags.push(tag);
    by.set(form, e);
  }
  return [...by.values()].map((e) => ({
    form: e.form,
    tags: e.tags,
    label: e.tags.map((t) => TAG_LABELS[t] ?? t).join(' / '),
    made_by: made,
  }));
}

/** The lemma of a word, by the reverse of the tables and rules above. */
export function lemmaOf(word: string, pos: string): string {
  const w = word.toLowerCase();
  if (!INFLECTABLE.has(pos)) return w;
  for (const [lemma, [past, pp]] of Object.entries(IRREGULAR_VERBS))
    if (w === past || w === pp) return lemma;
  for (const [lemma, pl] of Object.entries(IRREGULAR_NOUNS)) if (w === pl) return lemma;
  // The shorter bases first: a regular form is also its own lemma's base to the table (walked -> walked), so the word itself comes last.
  const guesses: string[] = [];
  if (w.endsWith('ies')) guesses.push(`${w.slice(0, -3)}y`);
  if (w.endsWith('ied')) guesses.push(`${w.slice(0, -3)}y`);
  if (w.endsWith('es')) guesses.push(w.slice(0, -2));
  if (w.endsWith('s')) guesses.push(w.slice(0, -1));
  if (w.endsWith('ed')) guesses.push(w.slice(0, -2), w.slice(0, -1), w.slice(0, -3));
  if (w.endsWith('ing')) guesses.push(w.slice(0, -3), `${w.slice(0, -3)}e`, w.slice(0, -4));
  for (const g of guesses) if (g.length > 1 && inflect(g, pos).some((e) => e.form === w)) return g;
  return w;
}

/** The tag a word has as written ("walked" is VBD), or '' when it is a plain form or the mock cannot tell. */
export function guessTag(word: string, pos: string): string {
  const w = word.toLowerCase();
  const lemma = lemmaOf(w, pos);
  const hit = inflect(lemma, pos).find((e) => e.form === w);
  if (!hit) return '';
  return hit.tags.includes('VBD') ? 'VBD' : hit.tags[0]!;
}

export const targetTags = (tag: string): string[] => (tag === 'VBP' ? ['VB'] : [tag]);

export interface MockCandidate extends LexiconForm {
  generated?: boolean;
}

/** Candidates in the tense and number of the slot: a source spelling when the passages have it, else a made form. */
export function keepFormCandidates(
  lexicon: readonly LexiconForm[],
  pos: string,
  original: string,
  tag: string,
  current: string,
  fallback: MockCandidate[],
): MockCandidate[] {
  if (!INFLECTABLE.has(pos) || !tag) return fallback;
  const want = targetTags(tag);
  const byLemma = new Map<string, LexiconForm[]>();
  for (const e of lexicon) {
    const k = (e.lemma || e.form).toLowerCase();
    byLemma.set(k, [...(byLemma.get(k) ?? []), e]);
  }
  const low = original.toLowerCase();
  const out: MockCandidate[] = [];
  for (const [lemma, entries] of byLemma) {
    const table = inflect(lemma, pos);
    const sourced = entries.filter((e) =>
      table.some((t) => t.form === e.form.toLowerCase() && t.tags.some((x) => want.includes(x))),
    );
    if (sourced.length) {
      out.push(...sourced.filter((e) => e.form.toLowerCase() !== low));
      continue;
    }
    const made = table.find((t) => t.tags.some((x) => want.includes(x)) && t.form !== low);
    if (made)
      out.push({
        form:
          current[0] &&
          current[0] === current[0].toUpperCase() &&
          current[0] !== current[0].toLowerCase()
            ? made.form[0]!.toUpperCase() + made.form.slice(1)
            : made.form,
        lemma,
        occurrences: [],
        generated: true,
      });
  }
  const seen = new Set<string>();
  const unique = out.filter(
    (c) => !seen.has(c.form.toLowerCase()) && seen.add(c.form.toLowerCase()),
  );
  return unique.length ? unique : fallback;
}

/** A plain-words role from the neighbouring tagged words (the engine reads spaCy's dependency parse). */
export function mockRole(
  words: { text: string; pos: string }[],
  i: number,
): { dep: string; label: string; text: string; head: string | null } | null {
  const w = words[i];
  if (!w) return null;
  const next = words.slice(i + 1).find((x) => x.pos === 'NOUN' || x.pos === 'VERB');
  const verbBefore = words
    .slice(0, i)
    .reverse()
    .find((x) => x.pos === 'VERB');
  const verbAfter = words.slice(i + 1).find((x) => x.pos === 'VERB');
  switch (w.pos) {
    case 'NOUN':
      return verbBefore
        ? {
            dep: 'dobj',
            label: 'object',
            text: `the object of “${verbBefore.text}”`,
            head: verbBefore.text,
          }
        : {
            dep: 'nsubj',
            label: 'subject',
            text: `the subject of “${verbAfter?.text ?? 'the sentence'}”`,
            head: verbAfter?.text ?? null,
          };
    case 'VERB':
      return { dep: 'ROOT', label: 'main verb', text: 'the main verb of its sentence', head: null };
    case 'ADJ':
      return {
        dep: 'amod',
        label: 'describing',
        text: `describes “${next?.text ?? 'the next word'}”`,
        head: next?.text ?? null,
      };
    case 'DET':
      return {
        dep: 'det',
        label: 'pointing out',
        text: `points out “${next?.text ?? 'the next word'}”`,
        head: next?.text ?? null,
      };
    default:
      return null;
  }
}

/** The window of `words` that matches `pattern` best, by exact part of speech (the engine gives half marks for near ones). */
export function bestWindow(
  pattern: readonly string[],
  words: readonly { pos: string }[],
): { at: number; score: number } | null {
  const n = pattern.length;
  if (n === 0 || words.length < n) return null;
  let best: { at: number; score: number } | null = null;
  for (let i = 0; i + n <= words.length; i++) {
    let sum = 0;
    for (let k = 0; k < n; k++) {
      const a = pattern[k]!;
      const b = words[i + k]!.pos;
      sum +=
        a === b ? 1 : (a === 'NOUN' || a === 'PROPN') && (b === 'NOUN' || b === 'PROPN') ? 0.5 : 0;
    }
    const score = sum / n;
    if (!best || score > best.score + 1e-9) {
      best = { at: i, score };
      if (score >= 1) break;
    }
  }
  return best;
}
export const acceptedMatch = (score: number, n: number): boolean =>
  n <= 2 ? score >= 1 - 1e-9 : score >= 0.67;
