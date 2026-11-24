import { act, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useApi } from '../../../src/api/provider';
import { unwrap } from '../../../src/api/client';
import type {
  CandidateItem,
  LexiconOut,
  Mark,
  StructureMatch,
  WordForm,
} from '../../../src/api/types';
import { computeHighlights } from '../../../src/features/compose/lib/highlights';
import {
  DRAG_THRESHOLD_PX,
  classifyGesture,
  distance,
} from '../../../src/features/compose/lib/gesture';
import {
  formChips,
  lemmaForWord,
  lemmaSpans,
  madeNote,
  patternLabel,
  patternSpans,
  selectionWordRange,
} from '../../../src/features/compose/lib/language';
import { filterCandidates } from '../../../src/features/compose/lib/candidates';
import { patchTokens } from '../../../src/features/compose/lib/tokens';
import { useComposeSession } from '../../../src/features/compose/session/useComposeSession';
import type { ComposeSession } from '../../../src/features/compose/session/useComposeSession';
import {
  acceptedMatch,
  bestWindow,
  guessTag,
  inflect,
  keepFormCandidates,
  lemmaOf,
} from '../../../src/mock/language';
import { names, setup } from '../library/harness';

// The language tools' logic, apart from the screen: the drag-or-click rule, lemma hover, the form chips and what
// they say about the sources, structure ranges, the mock's forms, and the session's swaps through forms and the list.

describe('click or drag', () => {
  it('a press that stays within the threshold is a click, however long it lasts', () => {
    const down = { x: 100, y: 100 };
    expect(classifyGesture(down, { x: 100, y: 100 })).toBe('click');
    expect(classifyGesture(down, { x: 103, y: 102 })).toBe('click');
    expect(classifyGesture(down, { x: 100 + DRAG_THRESHOLD_PX, y: 100 })).toBe('click');
    expect(classifyGesture(down, { x: 100 - 3, y: 100 + 4 })).toBe('click'); // exactly 5 px along the diagonal
  });
  it('further than the threshold is a drag, in any direction', () => {
    const down = { x: 100, y: 100 };
    expect(classifyGesture(down, { x: 100 + DRAG_THRESHOLD_PX + 1, y: 100 })).toBe('drag');
    expect(classifyGesture(down, { x: 100, y: 100 - 20 })).toBe('drag');
    expect(classifyGesture(down, { x: 140, y: 140 })).toBe('drag');
  });
  it('a press with no known start is not the sheet’s drag, and the distance is Euclidean', () => {
    expect(classifyGesture(null, { x: 5, y: 5 })).toBe('click');
    expect(distance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
    expect(classifyGesture({ x: 0, y: 0 }, { x: 4, y: 4 })).toBe('drag'); // 5.66 px
    expect(classifyGesture({ x: 0, y: 0 }, { x: 4, y: 4 }, 6)).toBe('click');
  });
});

const lexicon: LexiconOut['lexicon'] = {
  VERB: [
    {
      form: 'run',
      lemma: 'run',
      occurrences: [{ chunk_id: 'c1', char_start: 4, char_end: 7, rank: 1, score: 0.4 }],
    },
    {
      form: 'ran',
      lemma: 'run',
      occurrences: [{ chunk_id: 'c2', char_start: 10, char_end: 13, rank: 2, score: 0.3 }],
    },
    {
      form: 'runs',
      lemma: 'run',
      occurrences: [{ chunk_id: 'c1', char_start: 20, char_end: 24, rank: 1, score: 0.4 }],
    },
    {
      form: 'walk',
      lemma: 'walk',
      occurrences: [{ chunk_id: 'c3', char_start: 0, char_end: 4, rank: 3, score: 0.2 }],
    },
  ],
  NOUN: [
    {
      form: 'run',
      lemma: 'run',
      occurrences: [{ chunk_id: 'c3', char_start: 8, char_end: 11, rank: 3, score: 0.2 }],
    },
  ],
};
const base = {
  chunkIds: ['c1', 'c2', 'c3'],
  lexicon,
  marks: [] as Mark[],
  changes: [],
  theme: 'hover_all' as const,
  trailLength: 5,
  focus: null,
};
const kinds = (per: Map<string, { start: number; end: number; kind: string }[]>, id: string) =>
  (per.get(id) ?? []).map((h) => `${h.kind}:${h.start}-${h.end}`).sort();

describe('lemma-aware hover', () => {
  it('lights every form of the lemma in the passages, the word itself included', () => {
    const per = computeHighlights({
      ...base,
      hover: { pos: 'VERB', original: 'run', lemma: 'run' },
    });
    // the plain hover still lights the other verbs; the lemma kind comes on top of it and also lights the word itself
    expect(kinds(per, 'c1')).toEqual(['hover:20-24', 'lemma:20-24', 'lemma:4-7']);
    expect(kinds(per, 'c2')).toEqual(['hover:10-13', 'lemma:10-13']);
    // the same lemma as a noun is another word: not lit for a verb
    expect(kinds(per, 'c3')).toEqual(['hover:0-4']);
  });
  it('without a lemma the hover is what it was', () => {
    const per = computeHighlights({ ...base, hover: { pos: 'VERB', original: 'run' } });
    expect(kinds(per, 'c1')).toEqual(['hover:20-24']);
    expect(kinds(per, 'c2')).toEqual(['hover:10-13']);
  });
  it('reads a word’s lemma from the engine’s token, else from the passages’ lexicon', () => {
    expect(lemmaForWord('Ran', 'VERB', 'run', undefined)).toBe('run');
    expect(lemmaForWord('ran', 'VERB', undefined, lexicon)).toBe('run');
    expect(lemmaForWord('RAN', 'VERB', undefined, lexicon)).toBe('run');
    expect(lemmaForWord('run', 'VERB', 'run', undefined)).toBe('run');
    expect(lemmaForWord('sprinted', 'VERB', undefined, lexicon)).toBeNull();
  });
  it('patching a token for a swap drops its lemma, so the old word’s lemma is never used for the new one', () => {
    const tokens = [
      {
        occurrence_id: 0,
        char_start: 0,
        char_end: 3,
        text: 'ran',
        pos: 'VERB',
        is_word: true,
        lemma: 'run',
      },
      { occurrence_id: 1, char_start: 3, char_end: 4, text: ' ', pos: null, is_word: false },
    ];
    patchTokens(tokens, 0, 3, 'walked');
    expect(tokens[0]!.text).toBe('walked');
    expect('lemma' in tokens[0]!).toBe(false);
  });
  it('lemmaSpans lists the spans of every form', () => {
    expect(lemmaSpans(lexicon, 'VERB', 'RUN').map((s) => s.form)).toEqual(['run', 'ran', 'runs']);
    expect(lemmaSpans(lexicon, 'VERB', 'sit')).toEqual([]);
    expect(lemmaSpans(undefined, 'VERB', 'run')).toEqual([]);
  });
});

describe('what the passages show besides the hover', () => {
  it('a pinned lemma and a structure match are lit as their own kinds and touch nothing else', () => {
    const matches: StructureMatch[] = [
      {
        chunk_id: 'c2',
        char_start: 0,
        char_end: 9,
        score: 1,
        exact: true,
        rank: 2,
        pattern: ['DET', 'NOUN'],
      },
    ];
    const per = computeHighlights({
      ...base,
      hover: null,
      extras: { lemma: { pos: 'VERB', lemma: 'run' }, pattern: patternSpans(matches) },
    });
    expect(kinds(per, 'c1')).toEqual(['lemma:20-24', 'lemma:4-7']);
    expect(kinds(per, 'c2')).toEqual(['lemma:10-13', 'pattern:0-9']);
    expect(kinds(per, 'c3')).toEqual([]);
    const none = computeHighlights({ ...base, hover: null, extras: null });
    expect([...none.values()].every((v) => v.length === 0)).toBe(true);
  });
});

describe('other forms, marked by what the sources have', () => {
  const form = (over: Partial<WordForm>): WordForm => ({
    form: 'see',
    tags: ['VB'],
    label: 'base form',
    made_by: 'dictionary',
    in_sources: true,
    passages: 2,
    rank: 1,
    current: false,
    original: false,
    ...over,
  });
  it('says plainly which forms are not in the sources and which were made by rules', () => {
    const chips = formChips([
      form({}),
      form({ form: 'saw', label: 'past tense', in_sources: false, passages: 0, current: true }),
      form({
        form: 'groked',
        label: 'past tense',
        made_by: 'rules',
        in_sources: false,
        passages: 0,
      }),
      form({ form: 'seen', in_sources: null, passages: 0 }),
    ]);
    expect(chips[0]).toMatchObject({ form: 'see', inSources: true, byRules: false });
    expect(chips[0]!.description).toBe('base form, in 2 passages');
    expect(chips[1]!.description).toBe('past tense, not in your sources, the current word');
    expect(chips[2]).toMatchObject({ inSources: false, byRules: true });
    expect(chips[2]!.description).toContain('not in your sources');
    expect(chips[2]!.description).toContain('made by rules, may be wrong');
    expect(chips[3]!.inSources).toBeNull(); // no group chosen: nothing to compare with
    expect(chips[3]!.description).toBe('base form');
  });
  it('a made word on the page says so', () => {
    expect(madeNote({ generated: false, original: null, lemma: 'see' })).toBeNull();
    expect(madeNote({ generated: true, original: 'walked', lemma: 'walk' })).toContain(
      'Not in your sources',
    );
  });
});

describe('structure selections', () => {
  const tokens = [
    { occurrence_id: 0, char_start: 0, char_end: 3, text: 'The', pos: 'DET', is_word: true },
    { occurrence_id: 1, char_start: 3, char_end: 4, text: ' ', pos: null, is_word: false },
    { occurrence_id: 2, char_start: 4, char_end: 8, text: 'grey', pos: 'ADJ', is_word: true },
    { occurrence_id: 3, char_start: 8, char_end: 9, text: ' ', pos: null, is_word: false },
    { occurrence_id: 4, char_start: 9, char_end: 16, text: 'harbour', pos: 'NOUN', is_word: true },
    { occurrence_id: 5, char_start: 16, char_end: 17, text: '.', pos: null, is_word: false },
  ];
  it('a selection grows to whole words', () => {
    expect(selectionWordRange(tokens, 4, 6)).toEqual({ start: 4, end: 8, words: 1 });
    expect(selectionWordRange(tokens, 1, 6)).toEqual({ start: 0, end: 8, words: 2 });
    expect(selectionWordRange(tokens, 0, 17)).toEqual({ start: 0, end: 16, words: 3 });
    expect(selectionWordRange(tokens, 5, 12)).toEqual({ start: 4, end: 16, words: 2 });
  });
  it('a selection of no words asks nothing', () => {
    expect(selectionWordRange(tokens, 3, 4)).toBeNull();
    expect(selectionWordRange(tokens, 16, 17)).toBeNull();
    expect(selectionWordRange([], 0, 5)).toBeNull();
  });
  it('the pattern reads in plain words', () => {
    expect(
      patternLabel([{ pos: 'DET' }, { pos: 'ADJ' }, { pos: 'ZZ' }], {
        DET: 'determiner',
        ADJ: 'adjective',
      }),
    ).toBe('determiner · adjective · word');
  });
});

describe('the candidate list filter', () => {
  const item = (form: string, lemma: string, rank: number): CandidateItem => ({
    form,
    lemma,
    pos: 'VERB',
    rank,
    score: 0.1,
    count: 1,
    in_sources: true,
    generated: false,
    form_match: true,
    current: false,
  });
  const items = [item('hummed', 'hum', 1), item('turned', 'turn', 2), item('kept', 'keep', 3)];
  it('keeps the engine’s order and matches the form or the lemma, in any case', () => {
    expect(filterCandidates(items, '').map((i) => i.form)).toEqual(['hummed', 'turned', 'kept']);
    expect(filterCandidates(items, ' ED ').map((i) => i.form)).toEqual(['hummed', 'turned']);
    expect(filterCandidates(items, 'keep').map((i) => i.form)).toEqual(['kept']);
    expect(filterCandidates(items, 'zzz')).toEqual([]);
  });
});

describe('the mock’s word forms (invented content; the engine uses LemmInflect)', () => {
  it('irregular forms come from the table, regular ones from rules', () => {
    expect(inflect('see', 'VERB').map((f) => f.form)).toEqual([
      'see',
      'sees',
      'saw',
      'seen',
      'seeing',
    ]);
    expect(inflect('see', 'VERB').every((f) => f.made_by === 'dictionary')).toBe(true);
    expect(inflect('stop', 'VERB').map((f) => f.form)).toContain('stopped');
    expect(inflect('carry', 'VERB').map((f) => f.form)).toContain('carried');
    expect(inflect('child', 'NOUN').map((f) => f.form)).toEqual(['child', 'children']);
    expect(inflect('lantern', 'NOUN')[0]!.made_by).toBe('rules');
    expect(inflect('the', 'DET')).toEqual([]);
  });
  it('finds the lemma and the tag of a form', () => {
    expect(lemmaOf('walked', 'VERB')).toBe('walk');
    expect(lemmaOf('keeps', 'VERB')).toBe('keep');
    expect(lemmaOf('saw', 'VERB')).toBe('see');
    expect(lemmaOf('lights', 'NOUN')).toBe('light');
    expect(lemmaOf('harbour', 'NOUN')).toBe('harbour');
    expect(guessTag('walked', 'VERB')).toBe('VBD');
    expect(guessTag('walks', 'VERB')).toBe('VBZ');
    expect(guessTag('towers', 'NOUN')).toBe('NNS');
  });
  it('keep the form: a source spelling when the passages have it, else a made form with no passage', () => {
    const lex = [
      {
        form: 'hums',
        lemma: 'hum',
        occurrences: [{ chunk_id: 'c', char_start: 0, char_end: 4, rank: 1, score: 0.1 }],
      },
      {
        form: 'turned',
        lemma: 'turn',
        occurrences: [{ chunk_id: 'c', char_start: 5, char_end: 11, rank: 2, score: 0.1 }],
      },
      {
        form: 'keep',
        lemma: 'keep',
        occurrences: [{ chunk_id: 'd', char_start: 0, char_end: 4, rank: 3, score: 0.1 }],
      },
    ];
    const out = keepFormCandidates(lex, 'VERB', 'walked', 'VBD', 'walked', []);
    expect(out.map((c) => c.form)).toEqual(['hummed', 'turned', 'kept']);
    expect(out.map((c) => Boolean(c.generated))).toEqual([true, false, true]);
    expect(out[1]!.occurrences).toHaveLength(1);
    expect(out[0]!.occurrences).toEqual([]);
    // a capital slot makes capitalised forms
    expect(keepFormCandidates(lex, 'VERB', 'Walked', 'VBD', 'Walked', [])[0]!.form).toBe('Hummed');
    // not a kind of word that inflects, or no tag: the list is left as it was
    const fallback = [lex[0]!];
    expect(keepFormCandidates(lex, 'ADJ', 'grey', 'JJ', 'grey', fallback)).toBe(fallback);
    expect(keepFormCandidates(lex, 'VERB', 'walked', '', 'walked', fallback)).toBe(fallback);
  });
  it('structure windows and acceptance follow the engine’s rule', () => {
    const words = ['DET', 'ADJ', 'NOUN', 'VERB'].map((pos) => ({ pos }));
    expect(bestWindow(['ADJ', 'NOUN'], words)).toEqual({ at: 1, score: 1 });
    expect(bestWindow(['ADV', 'ADV', 'ADV', 'ADV', 'ADV'], words)).toBeNull();
    expect(acceptedMatch(1, 1)).toBe(true);
    expect(acceptedMatch(0.5, 2)).toBe(false);
    expect(acceptedMatch(0.75, 4)).toBe(true);
    expect(acceptedMatch(0.5, 4)).toBe(false);
  });
});

// ---- the session: choosing a word or a form is the same swap a click makes -----------------------------------------
let restore: () => void = () => undefined;
beforeEach(() => localStorage.removeItem('speculate.compose.keepForm'));
afterEach(() => restore());

interface Ids {
  textId: string;
  groupId: string;
}
const POEM = 'The grey harbour walked home and saw the lantern.';

function openPoem() {
  const box: { s: ComposeSession | null } = { s: null };
  function Session({ ids }: { ids: Ids }) {
    box.s = useComposeSession({
      textId: ids.textId,
      variantParam: 'original',
      groupParam: ids.groupId,
    });
    return null;
  }
  function Probe() {
    const api = useApi();
    const [ids, setIds] = useState<Ids | null>(null);
    useEffect(() => {
      void (async () => {
        const made = unwrap(await api.createText({ title: 'Forms', text: POEM })).text;
        const groups = unwrap(await api.listGroups()).groups;
        setIds({ textId: made.id, groupId: groups.find((g) => /rain/i.test(g.name))!.id });
      })();
    }, [api]);
    return ids ? <Session ids={ids} /> : null;
  }
  const ctx = setup(<Probe />);
  restore = ctx.restore;
  return { ...ctx, box };
}
const word = (box: { s: ComposeSession | null }, text: string) =>
  box.s!.tokens.find((t) => t.is_word && t.text === text)!;

describe('swaps by form and by list go through the same machinery as a click', () => {
  it('a chosen form is one undoable change with a mark, and the change count follows', async () => {
    const { box } = openPoem();
    await waitFor(() => expect(box.s?.tokens.length).toBeGreaterThan(0));
    await act(async () => box.s!.choose(word(box, 'walked'), 'walks', 'forms'));
    await waitFor(() => expect(box.s?.busy).toBe(false));
    const v = box.s!.variant!;
    expect(v.current_text).toContain('harbour walks home');
    expect(v.marks).toHaveLength(1);
    expect(v.marks[0]).toMatchObject({
      original: 'walked',
      current: 'walks',
      kind: 'swap',
      chunk_id: null,
    });
    expect(v.change_count).toBe(1);
    expect(v.can_undo).toBe(true);
    expect(box.s!.group?.id).toBe(v.group_id); // bound on the first swap, like a click
    // the tokens follow the text exactly
    expect(box.s!.tokens.map((t) => t.text).join('')).toBe(v.current_text);
    // switching again keeps it one changed word; choosing the original puts it back
    await act(async () => box.s!.choose(word(box, 'walks'), 'walking', 'forms'));
    await waitFor(() => expect(box.s?.busy).toBe(false));
    expect(box.s!.variant!.change_count).toBe(1);
    // one run of choices on one word is one step: it is still the first swap of the word, now to its latest form
    expect(box.s!.variant!.marks[0]!.kind).toBe('swap');
    await act(async () => void box.s!.undo());
    await waitFor(() => expect(box.s!.variant!.current_text).toBe(POEM));
    expect(box.s!.variant!.marks).toHaveLength(0);
    await act(async () => void box.s!.redo());
    await waitFor(() => expect(box.s!.variant!.current_text).toContain('walking'));
    // choosing the original puts the word back, and the run leaves no step to undo
    await act(async () => box.s!.choose(word(box, 'walking'), 'walked', 'forms'));
    await waitFor(() => expect(box.s?.busy).toBe(false));
    expect(box.s!.variant!.marks).toHaveLength(0);
    expect(box.s!.variant!.current_text).toBe(POEM);
    expect(box.s!.variant!.change_count).toBe(0);
  });

  it('a word chosen from the list is the swap a click on it would make: same article fix, same source', async () => {
    const { box, engine } = openPoem();
    await waitFor(() => expect(box.s?.tokens.length).toBeGreaterThan(0));
    await act(async () => box.s!.choose(word(box, 'lantern'), 'harbour', 'list'));
    await waitFor(() => expect(box.s?.busy).toBe(false));
    const v = box.s!.variant!;
    expect(v.current_text).toContain('saw the harbour.');
    expect(v.marks[0]).toMatchObject({ original: 'lantern', current: 'harbour', kind: 'swap' });
    expect(v.marks[0]!.chunk_id).not.toBeNull(); // a word the passages have keeps its passage
    expect(names(engine, 'POST', /\/choose$/)).toHaveLength(1);
    expect(names(engine, 'POST', /\/cycle$/)).toHaveLength(0);
    const sent = bodyOf(names(engine, 'POST', /\/choose$/)[0]) as Record<string, unknown>;
    expect(sent).toMatchObject({ form: 'harbour', via: 'list', group_id: box.s!.groupId });
  });

  it('refuses a word that is not one of the group’s, writing nothing', async () => {
    const { box } = openPoem();
    await waitFor(() => expect(box.s?.tokens.length).toBeGreaterThan(0));
    await act(async () => box.s!.choose(word(box, 'walked'), 'zzzz', 'list'));
    await waitFor(() => expect(box.s?.busy).toBe(false));
    expect(box.s!.variant?.marks ?? []).toHaveLength(0);
    expect(box.s!.variant?.change_count ?? 0).toBe(0);
  });

  it('keep the form is off until chosen, remembered, and sent only when on', async () => {
    const { box, engine } = openPoem();
    await waitFor(() => expect(box.s?.tokens.length).toBeGreaterThan(0));
    expect(box.s!.keepForm).toBe(false);
    await act(async () => box.s!.cycle(word(box, 'walked'), 1));
    await waitFor(() => expect(box.s?.busy).toBe(false));
    expect(bodyOf(names(engine, 'POST', /\/cycle$/)[0])).not.toHaveProperty('keep_form');
    expect(['gathers', 'hums', 'turns', 'glows', 'follows', 'keeps']).toContain(
      box.s!.variant!.marks[0]!.current,
    );
    await act(async () => void box.s!.undo());
    await waitFor(() => expect(box.s!.variant!.current_text).toBe(POEM));
    act(() => box.s!.setKeepForm(true));
    expect(localStorage.getItem('speculate.compose.keepForm')).toBe('1');
    await act(async () => box.s!.cycle(word(box, 'walked'), 1));
    await waitFor(() => expect(box.s?.busy).toBe(false));
    const sent = names(engine, 'POST', /\/cycle$/);
    expect(bodyOf(sent[sent.length - 1])).toMatchObject({ keep_form: true });
    // a made form is in the past tense of a source word and has no passage
    const mark = box.s!.variant!.marks[0]!;
    expect(mark.current).toMatch(/(ed|kept)$/);
  });
});

/** The body the mock engine recorded for a request (the harness types only its method and path). */
function bodyOf(request: unknown): unknown {
  return (request as { body?: unknown }).body;
}
