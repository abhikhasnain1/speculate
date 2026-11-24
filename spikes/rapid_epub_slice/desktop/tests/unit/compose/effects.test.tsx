import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { contrast } from '../../../src/ui/color';
import {
  BUILTIN_PRESETS,
  LIGHT_CONTEXT,
  MARK_DEFAULTS,
  MARK_STYLES,
  MarkedText,
  NIGHT_CONTEXT,
  PassageText,
  PASSAGE_DEFAULTS,
  applyPreset,
  effectsPayload,
  fadedColour,
  highlightStyle,
  inkFor,
  legibleFill,
  markParts,
  resolveEffects,
} from '../../../src/features/compose/effects';
import type { MarkLike, MarkStyle } from '../../../src/features/compose/effects';

const mark: MarkLike = { start: 4, end: 9, original: 'harbour', current: 'lantern', index: 0 };

describe('effects', () => {
  it('has every style from the plan, nine in all', () => {
    expect(MARK_STYLES.map((s) => s.id)).toEqual([
      'underline',
      'block',
      'rounded',
      'cite_sup',
      'cite_sub',
      'strike_ghost',
      'riso_overprint',
      'ink_bleed',
      'marginal_tick',
    ]);
  });
  it('MarkedText renders each style into DOM with its class (pure, no canvas)', () => {
    for (const s of MARK_STYLES) {
      const { container, unmount } = render(
        <MarkedText
          text="The lantern hums."
          marks={[mark]}
          effect={MARK_DEFAULTS[s.id as MarkStyle]}
          base={0}
        />,
      );
      expect(container.querySelector(`.fx-mark--${s.id}`)?.textContent).toBe('lante');
      expect(container.querySelector('canvas')).toBeNull();
      unmount();
    }
  });
  it('cite styles add the number and the margin twin; ghost adds the original word', () => {
    const cite = render(
      <MarkedText text="The lantern hums." marks={[mark]} effect={MARK_DEFAULTS.cite_sup} />,
    );
    expect(cite.container.querySelector('sup.fx-cite')?.textContent).toBe('1');
    expect(cite.container.querySelector('.fx-margin')?.textContent).toBe('1');
    const none = render(
      <MarkedText
        text="The lantern hums."
        marks={[mark]}
        effect={{ ...MARK_DEFAULTS.cite_sub, citations: 'off' }}
      />,
    );
    expect(none.container.querySelector('.fx-margin')).toBeNull();
    const ghost = render(
      <MarkedText text="The lantern hums." marks={[mark]} effect={MARK_DEFAULTS.strike_ghost} />,
    );
    expect(ghost.container.querySelector('.fx-ghost')?.textContent).toBe('harbour');
  });
  it('riso overprint multiplies on light ground and screens on night', () => {
    expect(markParts(mark, MARK_DEFAULTS.riso_overprint, LIGHT_CONTEXT).vars['--fx-blend']).toBe(
      'multiply',
    );
    expect(markParts(mark, MARK_DEFAULTS.riso_overprint, NIGHT_CONTEXT).vars['--fx-blend']).toBe(
      'screen',
    );
  });
  it('ink bleed references the SVG filter', () => {
    expect(markParts(mark, MARK_DEFAULTS.ink_bleed, LIGHT_CONTEXT).vars['--fx-filter']).toMatch(
      /^url\(#fx-bleed-[1-4]\)$/,
    );
  });
  it('text on a fill always has a contrasting ink, in both themes (review note)', () => {
    for (const ctx of [LIGHT_CONTEXT, NIGHT_CONTEXT]) {
      for (const fill of [
        '#ffe800',
        '#ff48b0',
        '#0078bf',
        '#1c1a17',
        '#914e72',
        '#00e5ff',
        '#b91c1c',
      ]) {
        const f = legibleFill(fill, 0.85, ctx);
        const bg = await_hex(fill, f.alpha, ctx.ground);
        expect(contrast(f.ink, bg), `${fill} on ${ctx.ground}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(highlightStyle('#ffe800').color).toBe('#1c1a17');
    expect(highlightStyle('#1c1a17').color).toBe('#ffffff');
    expect(inkFor('#ffffff')).toBe('#1c1a17');
  });
  it('a faded ghost word keeps 4.5:1 against its ground', () => {
    for (const ground of [LIGHT_CONTEXT.ground, NIGHT_CONTEXT.ground]) {
      expect(contrast(fadedColour('#b91c1c', 0.4, ground), ground)).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('passages render highlights by kind', () => {
    const { container } = render(
      <PassageText
        text="The patient lantern hums."
        effect={PASSAGE_DEFAULTS}
        highlights={[
          { start: 4, end: 11, kind: 'hover' },
          { start: 12, end: 19, kind: 'source', index: 1 },
        ]}
      />,
    );
    expect(container.querySelector('.fx-pass--hover')?.textContent).toBe('patient');
    expect(container.querySelector('.fx-pass--source')?.textContent).toBe('lantern');
    const idx = render(
      <PassageText
        text="a lantern"
        effect={{ ...PASSAGE_DEFAULTS, theme: 'margin_index' }}
        highlights={[{ start: 2, end: 9, kind: 'source', index: 2 }]}
      />,
    );
    expect(idx.container.querySelector('sup')?.textContent).toBe('3');
  });
  it('presets resolve and round-trip through format.block.effects', () => {
    expect(BUILTIN_PRESETS.map((p) => p.name)).toEqual([
      'Quiet underline',
      'Pink overprint',
      'Struck through',
      'Yellow bleed',
    ]);
    const cfg = applyPreset(BUILTIN_PRESETS[1]!);
    expect(cfg.marks.style).toBe('riso_overprint');
    const back = resolveEffects(effectsPayload(cfg), 'underline', 'hover_all');
    expect(back).toEqual(cfg);
    // without stored effects the variant's engine themes win
    expect(resolveEffects(undefined, 'cite_sup', 'trail').marks.style).toBe('cite_sup');
    expect(resolveEffects(undefined, 'cite_sup', 'trail').passages.theme).toBe('trail');
  });
});

function await_hex(fill: string, alpha: number, ground: string): string {
  // composite the fill over the ground exactly as the renderer does
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const f = p(fill);
  const g = p(ground);
  return `#${f
    .map((c, i) =>
      Math.round(g[i]! + (c - g[i]!) * alpha)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}
