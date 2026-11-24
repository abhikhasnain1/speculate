// R12 N1: rows of a Context frame are measured against their own page, so they stay level wherever the pages stand.
import { describe, expect, it } from 'vitest';
import { spanInPage } from '../../../src/features/zines/render/measure';
import type { PageGeom } from '../../../src/features/zines/render/measure';
import { linkedPlace } from '../../../src/features/zines/render/ContextBody';
import { blankPage } from '../../../src/features/zines/model';
import type { Frame, Page } from '../../../src/features/zines/model';

const page = (top: number, height = 400, layoutHeight = 400, flipped = false): PageGeom => ({
  top,
  height,
  layoutHeight,
  flipped,
});

describe('spanInPage', () => {
  it('reads a span from the page top, wherever the page stands on screen', () => {
    // the same word, 100 px below its page's top, on two pages stacked one above the other
    expect(spanInPage({ top: 150, bottom: 170 }, page(50)).top).toBe(100);
    expect(spanInPage({ top: 1050, bottom: 1070 }, page(950)).top).toBe(100);
  });
  it('undoes the zoom the page is drawn at', () => {
    expect(spanInPage({ top: 250, bottom: 290 }, page(50, 800, 400))).toEqual({
      top: 100,
      bottom: 120,
    });
  });
  it('reads a page turned upside down from its other edge', () => {
    // 100 px from the layout top is 300 px (of 400) from the visual top once the page is turned over
    const r = spanInPage({ top: 50 + 280, bottom: 50 + 300 }, page(50, 400, 400, true));
    expect(r.top).toBe(100);
    expect(r.bottom).toBe(120);
  });
  it('gives rows on a page and a poem on another page the same offset when the rows sit level on screen', () => {
    const poem = spanInPage({ top: 700, bottom: 720 }, page(500)).top; // 200 px down its page
    const box = spanInPage({ top: 130, bottom: 400 }, page(30)).top; // the rows' box starts 100 px down its page
    expect(poem - box).toBe(100);
  });
});

describe('linkedPlace', () => {
  const withFrame = (id: string): Page => ({ ...blankPage(`p-${id}`), frames: [{ id } as Frame] });
  const pages = ['cover', 'a', 'b', 'c', 'd', 'e'].map(withFrame);
  it('says same, facing or other by the spread', () => {
    expect(linkedPlace(pages, 'a', 'a2')).toBe('other'); // composition unknown
    const book = [...pages];
    book[1] = { ...book[1]!, frames: [{ id: 'host' }, { id: 'comp' }] as Frame[] };
    expect(linkedPlace(book, 'host', 'comp')).toBe('same');
    book[2] = { ...book[2]!, frames: [{ id: 'comp' }] as Frame[] };
    book[1] = { ...book[1]!, frames: [{ id: 'host' }] as Frame[] };
    expect(linkedPlace(book, 'host', 'comp')).toBe('facing'); // pages 2 and 3 are one spread
    book[2] = { ...book[2]!, frames: [] };
    book[3] = { ...book[3]!, frames: [{ id: 'comp' }] as Frame[] };
    expect(linkedPlace(book, 'host', 'comp')).toBe('other'); // the next spread
    expect(linkedPlace(null, 'host', 'comp')).toBe('other');
  });
  it('treats the cover as alone', () => {
    const book = [...pages];
    book[0] = { ...book[0]!, frames: [{ id: 'host' }] as Frame[] };
    book[1] = { ...book[1]!, frames: [{ id: 'comp' }] as Frame[] };
    expect(linkedPlace(book, 'host', 'comp')).toBe('other');
  });
});
