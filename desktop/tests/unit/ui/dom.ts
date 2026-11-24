import axe from 'axe-core';
import { expect } from 'vitest';

/** jsdom lacks several browser APIs Radix, react-resizable-panels and TanStack Virtual use. Import for side effects. */
class RO {
  private cb: ResizeObserverCallback;
  constructor(cb: ResizeObserverCallback) {
    this.cb = cb;
  }
  observe(target: Element) {
    const r = target.getBoundingClientRect();
    const size = [{ inlineSize: r.width, blockSize: r.height }];
    this.cb(
      [
        {
          target,
          contentRect: r,
          borderBoxSize: size,
          contentBoxSize: size,
          devicePixelContentBoxSize: size,
        } as unknown as ResizeObserverEntry,
      ],
      this as unknown as ResizeObserver,
    );
  }
  unobserve() {}
  disconnect() {}
}
const g = globalThis as Record<string, unknown>;
if (!g.ResizeObserver) g.ResizeObserver = RO;
if (!window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}
const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
proto.scrollIntoView ??= () => undefined;
// jsdom ignores scrollTop writes; keep the value so the virtualiser sees scrolling.
const scrollTops = new WeakMap<Element, number>();
Object.defineProperty(window.HTMLElement.prototype, 'scrollTop', {
  configurable: true,
  get() {
    return scrollTops.get(this as Element) ?? 0;
  },
  set(v: number) {
    scrollTops.set(this as Element, v);
  },
});
proto.scrollTo = function (this: HTMLElement, opts?: ScrollToOptions | number) {
  this.scrollTop = typeof opts === 'object' ? (opts.top ?? 0) : 0;
  this.dispatchEvent(new Event('scroll'));
};
// ProseMirror measures ranges when it scrolls the selection into view.
const emptyRects = () =>
  ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as unknown as DOMRectList;
const zeroRect = () =>
  ({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: 0,
    height: 0,
    toJSON() {},
  }) as DOMRect;
Range.prototype.getClientRects ??= emptyRects;
Range.prototype.getBoundingClientRect ??= zeroRect;
Element.prototype.getClientRects ??= emptyRects;
proto.hasPointerCapture ??= () => false;
proto.setPointerCapture ??= () => undefined;
proto.releasePointerCapture ??= () => undefined;
if (!('CSS' in g) || !(g.CSS as { escape?: unknown }).escape) {
  g.CSS = { escape: (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`) };
}

/** Give scroll containers a real size so the virtualiser renders rows. */
export function stubLayout(width: number, height: number): () => void {
  const el = window.HTMLElement.prototype;
  const saved = {
    rect: el.getBoundingClientRect,
    oh: Object.getOwnPropertyDescriptor(el, 'offsetHeight'),
    ow: Object.getOwnPropertyDescriptor(el, 'offsetWidth'),
    cw: Object.getOwnPropertyDescriptor(el, 'clientWidth'),
    ch: Object.getOwnPropertyDescriptor(el, 'clientHeight'),
    sh: Object.getOwnPropertyDescriptor(el, 'scrollHeight'),
  };
  el.getBoundingClientRect = function () {
    return {
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: width,
      bottom: height,
      width,
      height,
      toJSON() {},
    } as DOMRect;
  };
  Object.defineProperty(el, 'offsetHeight', { configurable: true, get: () => height });
  Object.defineProperty(el, 'offsetWidth', { configurable: true, get: () => width });
  Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => width });
  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => height });
  // the scroll content's declared height (the virtualiser sets it inline on the sizer)
  Object.defineProperty(el, 'scrollHeight', {
    configurable: true,
    get(this: HTMLElement) {
      const h = Number.parseFloat(
        (this.firstElementChild as HTMLElement | null)?.style.height ?? '',
      );
      return Number.isFinite(h) ? h : height;
    },
  });
  return () => {
    el.getBoundingClientRect = saved.rect;
    for (const [k, d] of [
      ['offsetHeight', saved.oh],
      ['offsetWidth', saved.ow],
      ['clientWidth', saved.cw],
      ['clientHeight', saved.ch],
      ['scrollHeight', saved.sh],
    ] as const) {
      if (d) Object.defineProperty(el, k, d);
      else delete (el as unknown as Record<string, unknown>)[k];
    }
  };
}

/** axe-core, minus the rules jsdom cannot evaluate (colour contrast is covered by tokens.test.ts). */
export async function expectNoA11yViolations(node: Element): Promise<void> {
  const result = await axe.run(node, {
    rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
  });
  const summary = result.violations.map(
    (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join('; ')})`,
  );
  expect(summary).toEqual([]);
}

/* Minimal DOM matchers (jest-dom is not a dependency). */
interface DomMatchers<R> {
  toBeInTheDocument(): R;
  toHaveAttribute(name: string, value?: string): R;
  toHaveValue(value: string): R;
  toHaveFocus(): R;
  toHaveTextContent(text: string): R;
  toHaveAccessibleDescription(text: string): R;
}
declare module 'vitest' {
  /* eslint-disable @typescript-eslint/no-unused-vars, @typescript-eslint/no-empty-object-type */
  interface Matchers<
    R extends void | Promise<void> = void | Promise<void>,
    T = unknown,
  > extends DomMatchers<R> {}
  /* eslint-enable @typescript-eslint/no-unused-vars, @typescript-eslint/no-empty-object-type */
}

function describedBy(el: Element): string {
  const ids = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
  return ids
    .map((id) => el.ownerDocument.getElementById(id)?.textContent ?? '')
    .join(' ')
    .trim();
}

expect.extend({
  toBeInTheDocument(received: Element | null) {
    const pass = !!received && received.ownerDocument.contains(received);
    return { pass, message: () => `expected element ${pass ? 'not ' : ''}to be in the document` };
  },
  toHaveAttribute(received: Element, name: string, value?: string) {
    const actual = received.getAttribute(name);
    const pass = value === undefined ? actual !== null : actual === value;
    return { pass, message: () => `expected ${name}=${String(value)}, got ${String(actual)}` };
  },
  toHaveValue(received: HTMLInputElement, value: string) {
    return {
      pass: received.value === value,
      message: () => `expected value ${value}, got ${received.value}`,
    };
  },
  toHaveFocus(received: Element) {
    return {
      pass: received.ownerDocument.activeElement === received,
      message: () => 'expected element to have focus',
    };
  },
  toHaveTextContent(received: Element, text: string) {
    const actual = received.textContent ?? '';
    return {
      pass: actual.includes(text),
      message: () => `expected text to include "${text}", got "${actual}"`,
    };
  },
  toHaveAccessibleDescription(received: Element, text: string) {
    const actual = describedBy(received);
    return {
      pass: actual === text,
      message: () => `expected description "${text}", got "${actual}"`,
    };
  },
});
