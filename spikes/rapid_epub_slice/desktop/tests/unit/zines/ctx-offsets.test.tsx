// W8: a Context row finds its sentence by the sentence's offset in the composition's text. The composition frame draws
// one block per line and the line breaks are not in the DOM, so a count of the drawn characters runs one short per line
// (two for a blank stanza line, three with CRLF): late sentences were measured against later words. Lines carry
// `data-at` / `data-len`, and the measure maps an offset to its line and the character within it.
import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MARK_DEFAULTS, MarkedText, TEXT_DEFAULTS } from '../../../src/features/compose/effects';
import { locateInLines, textOffsetBand } from '../../../src/features/zines/render/measure';
import { followNote } from '../../../src/features/zines/studio/ContextControls';

/** The lines of `text` as the frame draws them: where each starts and how long it is, breaks (LF, CRLF, CR) not counted. */
function linesOf(text: string, base = 0) {
  const out: { at: number; len: number }[] = [];
  const rx = /\r\n|\n|\r/g;
  let from = 0;
  for (let m = rx.exec(text); ; m = rx.exec(text)) {
    const to = m ? m.index : text.length;
    out.push({ at: base + from, len: to - from });
    if (!m) break;
    from = m.index + m[0].length;
  }
  return out;
}

describe('locateInLines', () => {
  const text = 'Tyger tyger\nburning bright\n\nIn the forests';
  const lines = linesOf(text);
  it('finds the line and the character in it, across several lines and a stanza break', () => {
    expect(locateInLines(lines, 0)).toEqual({ line: 0, k: 0 });
    expect(locateInLines(lines, 10)).toEqual({ line: 0, k: 10 });
    expect(locateInLines(lines, 12)).toEqual({ line: 1, k: 0 }); // after the first break
    expect(locateInLines(lines, text.indexOf('bright'))).toEqual({ line: 1, k: 8 });
    expect(locateInLines(lines, text.indexOf('forests'))).toEqual({ line: 3, k: 7 });
  });
  it('treats the blank stanza line as no text: an offset in it belongs to the next line', () => {
    const blankAt = text.indexOf('\n\n') + 1;
    expect(locateInLines(lines, blankAt)).toEqual({ line: 3, k: 0 });
  });
  it('counts a CRLF break as two characters', () => {
    const crlf = 'ab\r\ncd\r\n\r\nef';
    const l = linesOf(crlf);
    expect(l.map((x) => x.at)).toEqual([0, 4, 8, 10]);
    expect(locateInLines(l, crlf.indexOf('ef') + 1)).toEqual({ line: 3, k: 1 });
    expect(locateInLines(l, crlf.indexOf('cd'))).toEqual({ line: 1, k: 0 });
  });
  it('counts from the offsets of the page in the whole text (a base)', () => {
    const l = linesOf('one\ntwo', 100);
    expect(locateInLines(l, 104)).toEqual({ line: 1, k: 0 });
    expect(locateInLines(l, 106)).toEqual({ line: 1, k: 2 });
    // the sentence starts on another page of the poem: not drawn here
    expect(locateInLines(l, 40)).toBeNull();
    expect(locateInLines(l, 107)).toBeNull();
  });
});

describe('textOffsetBand on a composition drawn line by line', () => {
  let asked: { ch: string; line: number } | null = null;
  const proto = Range.prototype as unknown as Record<string, unknown>;
  let saved: { rects: unknown; box: unknown };
  beforeEach(() => {
    saved = { rects: proto.getClientRects, box: proto.getBoundingClientRect };
    // jsdom has no layout: a range answers with the line it is in (20 px a line) and remembers the character it covers
    const rect = function (this: Range) {
      const node = this.startContainer as Text;
      const para = node.parentElement!.closest('.fx-para')!;
      const line = Array.from(para.parentElement!.children).indexOf(para);
      asked = { ch: node.data.slice(this.startOffset, this.startOffset + 1), line };
      return { top: line * 20, bottom: line * 20 + 16, height: 16, left: 0, right: 1, width: 1 };
    };
    proto.getClientRects = function (this: Range) {
      return [rect.call(this)];
    };
    proto.getBoundingClientRect = function (this: Range) {
      return rect.call(this);
    };
  });
  afterEach(() => {
    proto.getClientRects = saved.rects;
    proto.getBoundingClientRect = saved.box;
  });

  const draw = (
    text: string,
    base: number,
    marks: Parameters<typeof MarkedText>[0]['marks'] = [],
  ) =>
    render(
      <div data-testid="poem">
        <MarkedText
          text={text}
          base={base}
          marks={marks}
          effect={MARK_DEFAULTS.underline}
          textEffect={TEXT_DEFAULTS}
          paragraphs
        />
      </div>,
    ).getByTestId('poem');

  it('marks each line with where it starts in the text and how long it is', () => {
    const poem = draw('ab\r\ncd\n\nef', 100);
    const at = [...poem.querySelectorAll<HTMLElement>('.fx-para')].map((p) => [
      p.dataset.at,
      p.dataset.len,
    ]);
    expect(at).toEqual([
      ['100', '2'],
      ['104', '2'],
      ['107', '0'],
      ['108', '2'],
    ]);
  });

  it.each([
    ['plain lines', 'Tyger tyger\nburning bright\nIn the forests of the night', 0],
    ['stanzas', 'Tyger tyger\nburning bright\n\nIn the forests\nof the night\n\nWhat hand', 0],
    ['CRLF', 'Tyger tyger\r\nburning bright\r\n\r\nIn the forests\r\nof the night', 0],
    ['a page base', 'Tyger tyger\nburning bright\n\nIn the forests\nof the night', 4096],
  ])('finds every character by its offset: %s', (_name, text, base) => {
    const poem = draw(text, base);
    const l = linesOf(text, base);
    for (let i = 0; i < text.length; i++) {
      if (/[\r\n]/.test(text[i]!)) continue;
      const band = textOffsetBand(poem, base + i);
      expect(band, `offset ${i}`).not.toBeNull();
      expect(asked?.ch, `character at ${i}`).toBe(text[i]);
      const want = l.findIndex((x) => base + i >= x.at && base + i < x.at + x.len);
      expect(band!.top, `line of ${i}`).toBe(want * 20);
    }
  });

  it('finds a word inside a changed (marked) stretch', () => {
    const text = 'Tyger tyger\nburning bright\nIn the forests';
    const at = text.indexOf('burning');
    const poem = draw(text, 0, [
      { start: at, end: at + 7, original: 'flaming', current: 'burning', index: 0 },
    ]);
    textOffsetBand(poem, text.indexOf('bright'));
    expect(asked).toEqual({ ch: 'b', line: 1 });
    textOffsetBand(poem, text.indexOf('forests'));
    expect(asked).toEqual({ ch: 'f', line: 2 });
  });

  it('says a sentence is not drawn here when it starts on another page of the poem', () => {
    const poem = draw('one\ntwo', 100);
    expect(textOffsetBand(poem, 5)).toBeNull();
    expect(textOffsetBand(poem, 900)).toBeNull();
  });
});

describe('followNote', () => {
  it('says what the rows do: follow on the same and facing page, flow elsewhere, with the way out', () => {
    expect(followNote('same', true, false)).toMatchObject({ on: true });
    expect(followNote('same', true, false).text).toMatch(/this page/);
    expect(followNote('facing', true, false).text).toMatch(/facing page/);
    expect(followNote('other', true, false)).toMatchObject({ on: false });
    expect(followNote('other', true, false).text).toMatch(/another spread.*flow/);
    expect(followNote('same', true, true).text).toMatch(/turned/);
    expect(followNote('other', false, false).on).toBe(false);
  });
});
