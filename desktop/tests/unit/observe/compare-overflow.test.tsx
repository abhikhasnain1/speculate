import '../ui/dom';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CompareCard, clampLinesFor } from '../../../src/features/observe/components/CompareCard';

// jsdom does no layout, so these tests give the passage text a pretend layout: `cpl` characters to a line, 18 px a
// line, and a clamp that hides everything beyond the card's --crow-lines. The card is then resized by changing `cpl`
// (its width) or `bodyH` (its height) and firing the ResizeObserver, as the browser does.
const layout = { cpl: 40, bodyH: 120 };
const observers = new Set<() => void>();
const saved = {
  ro: globalThis.ResizeObserver,
  sh: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight'),
  ch: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight'),
};
const isText = (el: HTMLElement) => el.classList.contains('sp-obs-crow__text');
const fullHeight = (el: HTMLElement) => Math.ceil((el.textContent ?? '').length / layout.cpl) * 18;
const linesOf = (el: HTMLElement) =>
  Number(el.closest('ul')?.style.getPropertyValue('--crow-lines') || 3);

beforeEach(() => {
  layout.cpl = 40;
  layout.bodyH = 120;
  observers.clear();
  globalThis.ResizeObserver = class {
    private fn: () => void;
    constructor(cb: ResizeObserverCallback) {
      this.fn = () => cb([], this as unknown as ResizeObserver);
    }
    observe() {
      observers.add(this.fn);
      this.fn();
    }
    unobserve() {}
    disconnect() {
      observers.delete(this.fn);
    }
  } as unknown as typeof ResizeObserver;
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return isText(this) ? fullHeight(this) : 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      if (isText(this)) {
        const li = this.closest('li');
        const open =
          li?.classList.contains('sp-obs-crow--open') ||
          li?.classList.contains('sp-obs-crow--whole');
        return open ? fullHeight(this) : Math.min(fullHeight(this), linesOf(this) * 18);
      }
      return this.classList.contains('sp-obs-tile__rows') ? layout.bodyH : 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => 300,
  });
});
afterEach(() => {
  globalThis.ResizeObserver = saved.ro;
  if (saved.sh) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', saved.sh);
  else delete (HTMLElement.prototype as unknown as Record<string, unknown>).scrollHeight;
  if (saved.ch) Object.defineProperty(HTMLElement.prototype, 'clientHeight', saved.ch);
  else delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientHeight;
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth;
});

const hit = (id: string, text: string) =>
  ({
    chunk_id: id,
    rank: 1,
    score: 0.5,
    source_title: 'S',
    text,
    page_start: null,
    position: 0,
  }) as never;
const noop = () => undefined;
const SHORT = 'A short passage that fits.'; // 1 line
const MEDIUM = 'word '.repeat(40).trim(); // 199 chars: 5 lines at 40 a line
const ONE_OVER = 'word '.repeat(30).trim(); // 149 chars: 4 lines at 40 a line, one past the 3-line clamp
const TWO_OVER = 'word '.repeat(37).trim(); // 184 chars: 5 lines at 40 a line, two past it
const LONG = 'long words '.repeat(60).trim(); // 659 chars: 17 lines

function card(texts: string[]) {
  return (
    <CompareCard
      index={0}
      cfg={{
        kind: 'query',
        db_id: 'db1',
        spec: { kind: 'text', text: 'x' },
        top_n: 2,
        per_source: false,
      }}
      box={{ x: 0, y: 0, w: 4, h: 10, collapsed: false }}
      dbTitle="DB"
      result={
        {
          index: 0,
          display: '"x"',
          model: 'm',
          top_n: texts.length,
          db_id: 'db1',
          group_id: null,
          results: texts.map((t, i) => hit(`c${i}`, t)),
        } as never
      }
      failed={false}
      dragging={false}
      showOverlap={false}
      shared={new Map()}
      selectedId=""
      onSelect={noop}
      onRetry={noop}
      onDuplicate={noop}
      onRemove={noop}
      onToggleCollapsed={noop}
      onGesture={noop}
      onGestureMove={noop}
      onGestureEnd={noop}
      onKey={noop}
    />
  );
}
const resize = () => act(() => observers.forEach((fn) => fn()));

describe('Compare: Show more / Show less', () => {
  it('a short passage has no toggle', () => {
    render(card([SHORT]));
    expect(screen.queryByRole('button', { name: /Show (more|less)/ })).toBeNull();
  });

  it('a passage of more than 150 characters that still fits has no toggle either', () => {
    layout.cpl = 400; // a wide card: 150 characters are one line
    render(card([MEDIUM]));
    expect(screen.queryByRole('button', { name: /Show (more|less)/ })).toBeNull();
  });

  it('a passage that runs only one line past the clamp is shown whole, with no toggle', () => {
    render(card([ONE_OVER]));
    expect(screen.queryByRole('button', { name: /Show (more|less)/ })).toBeNull();
    // shown whole: the clamp is lifted, so the last line is not hidden behind a button that is not there
    expect(document.querySelector('li')!.classList.contains('sp-obs-crow--whole')).toBe(true);
  });

  it('a passage two lines past the clamp gets the toggle', () => {
    render(card([TWO_OVER]));
    expect(screen.getByRole('button', { name: 'Show more' })).toBeTruthy();
  });

  it('a long passage has a toggle that opens and closes it, again and again', async () => {
    render(card([SHORT, LONG]));
    expect(screen.getAllByRole('button', { name: 'Show more' })).toHaveLength(1);
    for (let i = 0; i < 2; i++) {
      await userEvent.click(screen.getByRole('button', { name: 'Show more' }));
      const less = screen.getByRole('button', { name: 'Show less' });
      expect(less.getAttribute('aria-expanded')).toBe('true');
      expect(less.closest('li')!.classList.contains('sp-obs-crow--open')).toBe(true);
      await userEvent.click(less);
      expect(screen.getByRole('button', { name: 'Show more' }).getAttribute('aria-expanded')).toBe(
        'false',
      );
    }
  });

  it('a card resized wider shows the whole passage and drops the toggle, and brings it back when narrowed', () => {
    render(card([MEDIUM]));
    expect(screen.getByRole('button', { name: 'Show more' })).toBeTruthy();
    layout.cpl = 400;
    resize();
    expect(screen.queryByRole('button', { name: /Show (more|less)/ })).toBeNull();
    layout.cpl = 40;
    resize();
    expect(screen.getByRole('button', { name: 'Show more' })).toBeTruthy();
  });

  it('a card resized taller reveals more lines of a passage by itself', () => {
    layout.bodyH = 480; // one passage in a 480 px body allows 12 lines at most
    render(card([LONG])); // 17 lines at 40 a line
    expect(screen.getByRole('button', { name: 'Show more' })).toBeTruthy();
    const ul = document.querySelector<HTMLElement>('.sp-obs-tile__rows')!;
    expect(ul.style.getPropertyValue('--crow-lines')).toBe('12');
    layout.cpl = 60; // 11 lines: fits in the 12 the tall card allows
    resize();
    expect(screen.queryByRole('button', { name: /Show (more|less)/ })).toBeNull();
  });

  it('an open passage that fits after a resize has no toggle left to press', async () => {
    render(card([MEDIUM]));
    await userEvent.click(screen.getByRole('button', { name: 'Show more' }));
    layout.cpl = 400;
    resize();
    expect(screen.queryByRole('button', { name: /Show (more|less)/ })).toBeNull();
  });
});

describe('clampLinesFor', () => {
  it('is three lines for a crowded card and grows as the card has room to spare', () => {
    expect(clampLinesFor(480, 10)).toBe(3);
    expect(clampLinesFor(480, 3)).toBe(4); // each row also has a score line of its own
    expect(clampLinesFor(900, 1)).toBe(12);
    expect(clampLinesFor(0, 4)).toBe(3);
    expect(clampLinesFor(480, 0)).toBe(3);
  });
});
