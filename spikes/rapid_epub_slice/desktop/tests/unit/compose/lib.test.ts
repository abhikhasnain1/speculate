import { describe, expect, it } from 'vitest';
import { tokenize } from '../../../src/features/compose/lib/tokenize';
import {
  patchTokens,
  tokenIndexAt,
  tokenIndexStarting,
} from '../../../src/features/compose/lib/tokens';
import { DocMap, splitLines } from '../../../src/features/compose/lib/docmap';
import {
  diffAgainstEngine,
  diffText,
  normaliseBreaks,
} from '../../../src/features/compose/lib/textdiff';
import {
  diffRuns,
  marksForAttrs,
  normaliseSpans,
  pxToStep,
  spansOfRuns,
  stepToPx,
  piecesOf,
} from '../../../src/features/compose/lib/runs';
import { candidateSpans, computeHighlights } from '../../../src/features/compose/lib/highlights';

describe('tokenizer', () => {
  it('covers the text with no gaps; words keep inner joins', () => {
    const text = "The grey harbour's well-lit  lantern,\nok.";
    const t = tokenize(text);
    expect(t.map((x) => x.text).join('')).toBe(text);
    expect(t.filter((x) => x.is_word).map((x) => x.text)).toEqual([
      'The',
      'grey',
      "harbour's",
      'well-lit',
      'lantern',
      'ok',
    ]);
    expect(t.find((x) => x.text === '  ')?.is_word).toBe(false);
  });
  it('finds tokens by offset and patches them after a swap', () => {
    const t = tokenize('one two three');
    expect(tokenIndexAt(t, 5)).toBe(2);
    expect(tokenIndexStarting(t, 4)).toBe(2);
    patchTokens(t, 4, 7, 'quite');
    expect(t.map((x) => x.text).join('')).toBe('one quite three');
    expect(t[4]!.char_start).toBe(10);
    expect(tokenIndexAt(t, 12)).toBe(4);
  });
});

describe('DocMap', () => {
  it('maps characters to positions and back, with CRLF breaks', () => {
    const text = 'ab\r\ncd\n\nef';
    const { lines, breaks } = splitLines(text);
    expect(lines).toEqual(['ab', 'cd', '', 'ef']);
    expect(breaks).toEqual([2, 1, 1, 0]);
    const m = DocMap.fromText(text);
    expect(m.charToPos(0)).toBe(1);
    expect(m.charToPos(4)).toBe(1 + 4 + 0); // paragraph 2 content start = 4, char 4 is 'c'
    for (const c of [0, 1, 2, 4, 5, 8, 9, 10]) {
      expect(m.posToChar(m.charToPos(c))).toBe(c === 2 || c === 5 || c === 7 ? c : c);
    }
    expect(m.charToPos(text.length)).toBe(m.size - 1);
  });
  it('applies a page base', () => {
    const m = DocMap.fromText('xy\nz', 100);
    expect(m.charToPos(100)).toBe(1);
    expect(m.posToChar(m.charToPos(103))).toBe(103);
  });
});

describe('text diff', () => {
  it('is one contiguous replacement', () => {
    expect(diffText('abcdef', 'abXYef')).toEqual({ start: 2, endA: 4, replacement: 'XY' });
    expect(diffText('same', 'same')).toBeNull();
  });
  it('diffs the editor against engine text with CRLF in engine offsets', () => {
    const engine = 'ab\r\ncd';
    expect(normaliseBreaks(engine).norm).toBe('ab\ncd');
    expect(diffAgainstEngine(engine, 'ab\ncXd')).toEqual({ start: 5, endA: 5, replacement: 'X' });
    expect(diffAgainstEngine(engine, 'ab\ncd')).toBeNull();
  });
});

describe('format runs', () => {
  it('turns runs into marks and a diff into the minimal runs_set', () => {
    const old = spansOfRuns([{ start: 0, end: 5, bold: true }]);
    const next = normaliseSpans([
      { start: 0, end: 5, attrs: { bold: true } },
      { start: 5, end: 8, attrs: { italic: true } },
    ]);
    expect(diffRuns(old, next)).toEqual([
      {
        start: 5,
        end: 8,
        bold: false,
        italic: true,
        underline: false,
        strike: false,
        color: null,
        highlight: null,
        case: null,
        size_step: 0,
        font: null,
      },
    ]);
    expect(diffRuns(old, old)).toEqual([]);
    const removed = diffRuns(old, []);
    expect(removed).toHaveLength(1);
    expect(removed[0]).toMatchObject({ start: 0, end: 5, bold: false });
  });
  it('maps size steps both ways and builds marks', () => {
    expect(pxToStep(stepToPx(2, 18), 18)).toBe(2);
    expect(pxToStep(18, 18)).toBe(0);
    const marks = marksForAttrs(
      { bold: true, highlight: '#ffe800', size_step: 1, font: 'sans' },
      18,
    );
    expect(marks.map((m) => m.type)).toEqual(['bold', 'highlight', 'textStyle']);
    expect(marks[2]!.attrs).toMatchObject({ fontFamily: 'Inter', fontSize: '20.5px' });
  });
  it('splits text into pieces at run edges', () => {
    const p = piecesOf('hello world', 10, [{ start: 12, end: 15, attrs: { bold: true } }]);
    expect(p.map((x) => x.text)).toEqual(['he', 'llo', ' world']);
  });
});

describe('passage highlights', () => {
  const lexicon = {
    NOUN: [
      {
        form: 'road',
        lemma: 'road',
        occurrences: [{ chunk_id: 'c1', char_start: 6, char_end: 10, rank: 1, score: 0.9 }],
      },
      {
        form: 'sea',
        lemma: 'sea',
        occurrences: [{ chunk_id: 'c2', char_start: 0, char_end: 3, rank: 2, score: 0.8 }],
      },
    ],
  };
  it('hover lights candidates of the same part of speech, not the original form', () => {
    expect(candidateSpans(lexicon, 'NOUN', 'road').map((c) => c.form)).toEqual(['sea']);
    const per = computeHighlights({
      chunkIds: ['c1', 'c2'],
      hover: { pos: 'NOUN', original: 'road' },
      lexicon,
      marks: [],
      changes: [],
      theme: 'hover_all',
      trailLength: 5,
      focus: null,
    });
    expect(per.get('c1')).toEqual([]);
    expect(per.get('c2')).toEqual([{ start: 0, end: 3, kind: 'hover' }]);
  });
});
