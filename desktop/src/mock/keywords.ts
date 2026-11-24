// The mock's version of POST /v2/databases/{id}/keywords: the same weighted log-odds score as
// engine/wisp_slice/v2/keywords.py, over the mock's own passage texts, with a smaller stop-word list than
// engine/wisp_slice/v2/vocab.py. Plural folding is the same rule, so "lanterns" counts toward "lantern".

const STOP = new Set(
  `a about above after again all also an and any are as at be been but by can did do does for from had has have he her
  him his how i if in into is it its just like more most no not of off on one only or other our out over she so some
  such than that the their them then there these they this those through to too under up very was we were what when
  where which while who will with would you your keeps keep`.split(/\s+/),
);
const WORD = /[^\W\d_]+/gu;
const PRIOR = 500;
const SMALL_SELECTION = 3;

export function fold(word: string): string {
  if (word.length <= 3 || /(ss|us|is|ics|ous)$/.test(word)) return word;
  if (word.endsWith('ies') && word.length > 4) return `${word.slice(0, -3)}y`;
  if (/(sses|xes|ches|shes|zes)$/.test(word)) return word.slice(0, -2);
  if (word.endsWith('s')) return word.slice(0, -1);
  return word;
}

/** The content words of a text in order, each as [folded form, the form it was written in]. */
function pairs(text: string): [string, string][] {
  const out: [string, string][] = [];
  for (const m of text.toLowerCase().matchAll(WORD)) {
    const w = fold(m[0]);
    if (w.length >= 3 && !STOP.has(w) && !STOP.has(m[0])) out.push([w, m[0]]);
  }
  return out;
}

/** Folded content words of a text, in order: what is counted. */
export function tokens(text: string): string[] {
  return pairs(text).map(([w]) => w);
}

export interface KeywordOut {
  word: string;
  count: number;
  rest_count: number;
  passages: number;
  score: number;
}

/** Words the rows use more than the rest, best first. `rows[i]` says whether passage `i` is in the selection. */
export function keynessWords(
  texts: readonly string[],
  rows: readonly boolean[],
  limit: number,
  minCount?: number,
): { words: KeywordOut[]; selectionWords: number; restWords: number } {
  const total = new Map<string, number>();
  const selected = new Map<string, number>();
  const docs = new Map<string, number>();
  // The form people will recognise (and a Must contain search matches): the commonest spelling of each folded word.
  const spelled = new Map<string, Map<string, number>>();
  let nSel = 0;
  let nAll = 0;
  texts.forEach((text, i) => {
    const seen = new Set<string>();
    for (const [w, written] of pairs(text)) {
      const forms = spelled.get(w) ?? new Map<string, number>();
      forms.set(written, (forms.get(written) ?? 0) + 1);
      spelled.set(w, forms);
      total.set(w, (total.get(w) ?? 0) + 1);
      nAll++;
      if (rows[i]) {
        selected.set(w, (selected.get(w) ?? 0) + 1);
        nSel++;
        seen.add(w);
      }
    }
    for (const w of seen) docs.set(w, (docs.get(w) ?? 0) + 1);
  });
  const surfaceOf = (key: string): string =>
    [...(spelled.get(key) ?? new Map([[key, 1]]))].sort(
      (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1),
    )[0]![0];
  const size = rows.filter(Boolean).length;
  const nRest = nAll - nSel;
  const need = minCount ?? (size < SMALL_SELECTION ? 1 : 2);
  const scored: (KeywordOut & { key: string })[] = [];
  for (const [w, all] of total) {
    const y = selected.get(w) ?? 0;
    const rest = all - y;
    if (y < need || y * Math.max(nRest, 1) <= rest * Math.max(nSel, 1)) continue;
    const alpha = (PRIOR * all) / Math.max(nAll, 1);
    const aSel = y + alpha;
    const aRest = rest + alpha;
    const odds =
      Math.log(aSel / Math.max(nSel + PRIOR - aSel, 1e-12)) -
      Math.log(aRest / Math.max(nRest + PRIOR - aRest, 1e-12));
    const z = odds / Math.sqrt(1 / aSel + 1 / aRest);
    if (!(z > 0)) continue;
    scored.push({
      key: w,
      word: w,
      count: y,
      rest_count: rest,
      passages: docs.get(w) ?? 0,
      score: Math.round(z * 10000) / 10000,
    });
  }
  scored.sort((a, b) => b.score - a.score || (a.key < b.key ? -1 : 1));
  return {
    words: scored.slice(0, limit).map((w) => ({
      word: surfaceOf(w.key),
      count: w.count,
      rest_count: w.rest_count,
      passages: w.passages,
      score: w.score,
    })),
    selectionWords: nSel,
    restWords: nRest,
  };
}
