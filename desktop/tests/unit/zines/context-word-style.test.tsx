// A Context frame draws its replacement words in the composition's Word style, in every view; a blank line is one clean
// stanza break (marked, nothing else about the text changes).
import { QueryClient } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import {
  MARK_DEFAULTS,
  MARK_STYLES,
  MarkedText,
  TEXT_DEFAULTS,
} from '../../../src/features/compose/effects';
import {
  ContextShell,
  contextContentKey,
  resolveContextEffects,
} from '../../../src/features/zines/render/ContextBody';
import { RenderEnvContext, makeEnv } from '../../../src/features/zines/render/env';
import { PagesContext } from '../../../src/features/zines/render/linked';
import { newCompContextFrame, newCompositionFrame } from '../../../src/features/zines/model';
import type { CompositionFrame, ContextView } from '../../../src/features/zines/model';
import { directMockApi } from '../../contract/helpers';

const env = makeEnv({ zineId: 'z', pageW: 148, pageH: 210, mode: 'view' });
const box = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };

function setup() {
  const { api, engine } = directMockApi();
  const v = [...engine.variantStore.values()].find((x) => x.name === 'Rain pass')!;
  // change a few words, as the Compose cycle does (the words are read again after each swap: a new word of another
  // length moves the ones after it)
  const words = () =>
    (
      engine.handle('GET', `/v2/variants/${v.id}`, null).body as {
        variant: { tokens: { char_start: number; char_end: number; is_word: boolean }[] };
      }
    ).variant.tokens.filter((t) => t.is_word);
  let done = 0;
  for (let k = 0; k < words().length && done < 4; k++) {
    const tok = words()[k]!;
    const r = engine.handle('POST', `/v2/variants/${v.id}/cycle`, {
      expected_revision: v.revision,
      char_start: tok.char_start,
      char_end: tok.char_end,
      group_id: v.group_id,
      direction: 'next',
    });
    if (r.status === 200) done += 1;
  }
  if (done < 2) throw new Error('the mock changed too few words');
  const comp = (style: string, extra: Record<string, unknown> = {}): CompositionFrame => ({
    ...newCompositionFrame(box),
    id: 'c',
    variant_id: v.id,
    revision: null,
    block: { effects: { marks: { style }, ...extra } } as CompositionFrame['block'],
  });
  const view = (c: CompositionFrame, kind: ContextView, hostOver: Record<string, unknown> = {}) => {
    const host = { ...newCompContextFrame(box, 'c', kind), id: 'x', ...hostOver };
    const display = { ...host, ...(hostOver.display as object | undefined) };
    return render(
      <ApiProvider api={api} queryClient={new QueryClient()}>
        <RenderEnvContext.Provider value={env}>
          <PagesContext.Provider value={null}>
            <div style={{ position: 'relative' }}>
              <ContextShell
                host={host}
                comp={c}
                view={kind}
                align={false}
                place="same"
                display={display}
                env={env}
              />
            </div>
          </PagesContext.Provider>
        </RenderEnvContext.Provider>
      </ApiProvider>,
    );
  };
  return { view, comp, marks: v.marks.length };
}

const ALL_PARTS = {
  show_number: true,
  show_original: true,
  strike_original: true,
  show_arrow: true,
  show_replacement: true,
};

describe('Context rows wear the composition Word style', () => {
  for (const kind of ['replaced', 'sentences'] as const)
    describe(`in the ${kind} view`, () => {
      for (const s of MARK_STYLES) {
        it(`${s.id}: the composition's mark class, and no second number or ghost`, async () => {
          const t = setup();
          const { container } = t.view(t.comp(s.id), kind, { display: ALL_PARTS });
          await waitFor(() =>
            expect(container.querySelectorAll('.zc-now').length).toBeGreaterThan(0),
          );
          const nows = [...container.querySelectorAll('.zc-now')];
          for (const n of nows) {
            const mark = n.querySelector('.fx-mark');
            expect(mark?.className).toContain(`fx-mark--${s.id}`);
            expect(mark?.getAttribute('title')).toBeNull();
            // the row already says the number and the original word: nothing is added around the word
            expect(
              n.querySelector('.fx-cite, .fx-margin, .fx-ghost, .fx-tick, .fx-after'),
            ).toBeNull();
          }
          expect(container.querySelectorAll('.zc-n').length).toBe(nows.length);
          expect(container.querySelectorAll('.zc-was').length).toBe(nows.length);
        });
      }
    });

  it('by default only the replaced words show, each in the effect of the composition: no number, arrow or new word', async () => {
    const t = setup();
    const { container } = t.view(t.comp('rounded'), 'replaced');
    await waitFor(() => expect(container.querySelectorAll('.zc-was').length).toBeGreaterThan(0));
    for (const w of container.querySelectorAll('.zc-was'))
      expect(w.querySelector('.fx-mark')?.className).toContain('fx-mark--rounded');
    expect(container.querySelector('.zc-n, .zc-arrow, .zc-now, .zc-src, .zc-label')).toBeNull();
    expect(container.querySelector('.zc-struck')).toBeNull();
  });

  it('numbers come on by themselves for a composition with citation numbers, unless switched off', async () => {
    const t = setup();
    const on = t.view(t.comp('cite_sup'), 'replaced');
    await waitFor(() => expect(on.container.querySelectorAll('.zc-n').length).toBeGreaterThan(0));
    on.unmount();
    const off = t.view(t.comp('cite_sup'), 'replaced', { show_number: false });
    await waitFor(() => expect(off.container.querySelector('.zc-was')).not.toBeNull());
    expect(off.container.querySelector('.zc-n')).toBeNull();
  });

  it('a Context starts in the text style of its composition, and its own block overrides it', async () => {
    const t = setup();
    const c = { ...t.comp('underline'), block: { font: 'sans', leading: 2, effects: {} } } as never;
    const a = t.view(c, 'replaced');
    await waitFor(() => expect(a.container.querySelector('.zf-contextof')).not.toBeNull());
    const flow = a.container.querySelector<HTMLElement>('.zf-contextof')!;
    expect(flow.style.lineHeight).toBe('2');
    a.unmount();
    const b = t.view(c, 'replaced', { block: { leading: 1.1 } });
    await waitFor(() => expect(b.container.querySelector('.zf-contextof')).not.toBeNull());
    expect(b.container.querySelector<HTMLElement>('.zf-contextof')!.style.lineHeight).toBe('1.1');
  });

  it('each part wears its own style; the number badge takes a full box', async () => {
    const t = setup();
    const { container } = t.view(t.comp('underline'), 'replaced', {
      show_number: true,
      part_styles: {
        number: { border_style: 'dashed', radius: 0.1, border_w: 0.12, color: '#ff0000' },
      },
    });
    await waitFor(() => expect(container.querySelector('.zc-n')).not.toBeNull());
    const n = container.querySelector<HTMLElement>('.zc-n')!;
    expect(n.style.borderStyle).toBe('dashed');
    expect(n.style.borderRadius).toBe('0.1em');
    expect(n.style.color).toBe('rgb(255, 0, 0)');
  });

  it("a frame's own effects override the composition's", async () => {
    const t = setup();
    const { container } = t.view(t.comp('underline'), 'replaced', {
      effects: { marks: { style: 'rounded' } },
    });
    await waitFor(() => expect(container.querySelector('.zc-was .fx-mark')).not.toBeNull());
    expect(container.querySelector('.zc-was .fx-mark')!.className).toContain('fx-mark--rounded');
  });

  it('ink bleed brings its own filters, so a page with no composition on it still draws it', async () => {
    const t = setup();
    const { container } = t.view(t.comp('ink_bleed'), 'replaced');
    await waitFor(() =>
      expect(container.querySelector('.zc-was .fx-mark--ink_bleed')).not.toBeNull(),
    );
    expect(container.querySelector('#fx-bleed-1')).not.toBeNull();
    const plain = setup().view(setup().comp('underline'), 'replaced');
    await waitFor(() => expect(plain.container.querySelector('.zc-was')).not.toBeNull());
    expect(plain.container.querySelector('#fx-bleed-1')).toBeNull();
  });

  it("resolves composition effects, then the frame's own, with the same merge for every view", () => {
    const t = setup();
    const c = t.comp('block');
    const host = { ...newCompContextFrame(box, 'c'), id: 'x' };
    expect(resolveContextEffects(env, host, c, undefined).marks.style).toBe('block');
    const own = { ...host, effects: { marks: { style: 'cite_sup' } } } as typeof host;
    expect(resolveContextEffects(env, own, c, undefined).marks.style).toBe('cite_sup');
    // the composition frame drawing its own context is the same thing, not a second layer
    expect(resolveContextEffects(env, c, c, undefined).marks.style).toBe('block');
    expect(
      resolveContextEffects(env, host, newCompositionFrame(box), {
        format: undefined,
        mark_theme: 'rounded',
      } as never).marks.style,
    ).toBe('rounded');
  });

  it('the content key changes with the style, so the fit and the aligned rows measure again', () => {
    const t = setup();
    const host = { ...newCompContextFrame(box, 'c'), id: 'x' };
    const key = (style: string, extra: Record<string, unknown> = {}) =>
      contextContentKey({
        hostId: 'x',
        view: 'sentences',
        beside: true,
        variantId: 'v',
        revision: 1,
        page: 0,
        marks: [{ index: 0, current: 'sea' }],
        members: 0,
        rowsSig: 'flow',
        effects: resolveContextEffects(env, host, t.comp(style, extra), undefined),
      });
    expect(key('underline')).not.toBe(key('block'));
    expect(key('underline')).not.toBe(
      key('underline', { marks: { style: 'underline', padX: 0.4 } }),
    );
    expect(key('block')).toBe(key('block'));
  });
});

describe('blank lines', () => {
  const props = {
    effect: MARK_DEFAULTS.block,
    textEffect: { ...TEXT_DEFAULTS, paragraphSpacing: 1 },
  };
  const text = 'one two\n\nthree\n  \t\n\n\nfour\n';
  it('marks empty and whitespace-only lines blank, and only those', () => {
    const { container } = render(<MarkedText text={text} marks={[]} paragraphs {...props} />);
    const paras = [...container.querySelectorAll('.fx-para')];
    expect(paras.map((p) => p.classList.contains('fx-para--blank'))).toEqual([
      false,
      true,
      false,
      true,
      true,
      true,
      false,
      true,
    ]);
  });
  it('changes nothing else: the same paragraphs, the same text, the same marks', () => {
    const marks = [{ start: 4, end: 7, original: 'x', current: 'two', index: 0 }];
    const { container } = render(<MarkedText text={text} marks={marks} paragraphs {...props} />);
    const paras = [...container.querySelectorAll('.fx-para')];
    expect(paras).toHaveLength(text.split('\n').length);
    expect(paras.map((p) => p.textContent)).toEqual(text.split('\n'));
    expect(container.querySelector('.fx-scope')!.textContent).toBe(text.replace(/\n/g, ''));
    expect(container.querySelector('.fx-mark')!.textContent).toBe('two');
  });
});
