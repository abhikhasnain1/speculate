import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  BUILTIN_PRESETS,
  FX_RANGE,
  LIGHT_CONTEXT,
  MARK_DEFAULTS,
  MARK_STYLES,
  MarkedText,
  NIGHT_CONTEXT,
  STYLE_BOX,
  TEXT_DEFAULTS,
  applyPreset,
  citationRange,
  effectScopeStyle,
  effectsPayload,
  markLeadingExtra,
  markParts,
  resolveEffects,
  sentenceContext,
  sentenceSpans,
} from '../../../src/features/compose/effects';
import type { MarkLike, MarkStyle } from '../../../src/features/compose/effects';

const mark: MarkLike = { start: 4, end: 9, original: 'harbour', current: 'lantern', index: 0 };
const IDS = MARK_STYLES.map((s) => s.id as MarkStyle);

describe('effect defaults', () => {
  it('every style carries every parameter, and its box is the one it always had', () => {
    for (const id of IDS) {
      const d = MARK_DEFAULTS[id];
      expect(d.style).toBe(id);
      expect({ padX: d.padX, padY: d.padY, marginX: d.marginX, marginY: d.marginY }).toEqual(
        STYLE_BOX[id],
      );
      expect(d.tidy).toBe(true);
      expect(d.overprint).toBe(false);
      expect(d.blend).toBe('auto');
      for (const k of [
        'grain',
        'roughness',
        'wobble',
        'skew',
        'jitter',
        'misAngle',
        'shadow',
      ] as const)
        expect(d[k], `${id}.${k}`).toBe(0);
    }
  });

  it('no stored effects resolves to the defaults of the variant theme, text included', () => {
    const r = resolveEffects(undefined, 'rounded', 'trail');
    expect(r.marks).toEqual(MARK_DEFAULTS.rounded);
    expect(r.text).toEqual(TEXT_DEFAULTS);
    expect(r.passages.theme).toBe('trail');
  });

  it('keeps the composition word gap and the standing line-height bump when nothing is touched', () => {
    for (const id of IDS) {
      const style = effectScopeStyle({ marks: MARK_DEFAULTS[id], text: TEXT_DEFAULTS });
      expect(style['--fx-word-gap']).toBe('0.14em');
      const extra = id === 'cite_sup' || id === 'cite_sub' ? 0.2 : 0;
      expect(Number(style['--fx-leading-bump'])).toBeCloseTo(0.1 + extra, 5);
      expect(style['--fx-weight']).toBeUndefined();
    }
  });

  it('holds stored junk inside the ranges the drawer offers', () => {
    const r = resolveEffects(
      {
        marks: {
          style: 'block',
          padX: 99,
          padY: -3,
          shadow: 'x',
          borderStyle: 'wavy',
          blend: 'nope',
        },
        text: { weight: 5000, wordSpacing: -4, indent: Number.NaN },
      },
      'block',
      'hover_all',
    );
    expect(r.marks.padX).toBe(FX_RANGE.padX[1]);
    expect(r.marks.padY).toBe(FX_RANGE.padY[0]);
    expect(r.marks.shadow).toBe(0);
    expect(r.marks.borderStyle).toBe('solid');
    expect(r.marks.blend).toBe('auto');
    expect(r.text.weight).toBe(900);
    expect(r.text.wordSpacing).toBe(FX_RANGE.wordSpacing[0]);
    expect(r.text.indent).toBe(0);
  });
});

describe('migration of compositions stored before the full controls', () => {
  it('an old effects object resolves to the same look: every old field survives, every new one is a default', () => {
    for (const id of IDS) {
      const old = {
        style: id,
        color: '#123456',
        intensity: 0.7,
        thickness: 3,
        offset: 3,
        radius: 9,
        ghostOpacity: 0.4,
        citations: 'notes',
      };
      const r = resolveEffects({ preset: 'x', marks: old }, 'block', 'hover_all');
      const d = MARK_DEFAULTS[id];
      expect(r.marks).toEqual({
        ...d,
        ...old,
        // the two migrations: riso's off-register distance, and the ink bleed level that followed the intensity
        misX: id === 'riso_overprint' ? 3 : 0,
        misY: id === 'riso_overprint' ? 1.8 : 0,
        bleed: id === 'ink_bleed' ? 0.7 : 0,
      });
      expect(r.text).toEqual(TEXT_DEFAULTS);
    }
  });

  it('old riso offset becomes misregistration (60% of it down) and keeps its CSS', () => {
    const r = resolveEffects(
      { marks: { style: 'riso_overprint', offset: 5 } },
      'block',
      'hover_all',
    );
    expect([r.marks.misX, r.marks.misY]).toEqual([5, 3]);
    const parts = markParts(mark, r.marks, LIGHT_CONTEXT);
    expect(parts.vars['--fx-dx']).toBe('5px');
    expect(parts.vars['--fx-dy']).toBe('3px');
    expect(parts.vars['--fx-blend']).toBe('multiply');
  });

  it('old ink bleed keeps the filter level its intensity chose', () => {
    for (const [intensity, level] of [
      [0.1, 1],
      [0.5, 3],
      [0.9, 4],
    ] as const) {
      const r = resolveEffects({ marks: { style: 'ink_bleed', intensity } }, 'block', 'hover_all');
      expect(markParts(mark, r.marks, LIGHT_CONTEXT).vars['--fx-filter']).toBe(
        `url(#fx-bleed-${level})`,
      );
    }
  });

  it('old boxes keep their padding and margin in the CSS variables', () => {
    const v = (id: MarkStyle) => markParts(mark, MARK_DEFAULTS[id], LIGHT_CONTEXT).vars;
    expect(v('block')['--fx-padx']).toBe('0.2em');
    expect(v('block')['--fx-pady']).toBe('0.04em');
    expect(v('block')['--fx-mgnx']).toBe('0.04em');
    expect(v('riso_overprint')['--fx-padx']).toBe('0.12em');
    expect(v('ink_bleed')['--fx-padx']).toBe('0.16em');
    expect(v('underline')['--fx-padx']).toBe('0.06em');
    expect(v('underline')['--fx-bw']).toBeUndefined();
    expect(v('underline')['--fx-shadow']).toBeUndefined();
  });

  it('the stored payload round-trips: resolve(payload(cfg)) equals cfg', () => {
    const cfg = applyPreset(BUILTIN_PRESETS[1]!);
    cfg.marks = {
      ...cfg.marks,
      padX: 0.3,
      grain: 0.4,
      blend: 'screen',
      overprint: true,
      tidy: false,
    };
    cfg.text = { weight: 600, wordSpacing: 0.3, paragraphSpacing: 1, indent: 1.5 };
    const back = resolveEffects(
      JSON.parse(JSON.stringify(effectsPayload(cfg))),
      'block',
      'hover_all',
    );
    expect(back).toEqual(cfg);
  });
});

describe('presets', () => {
  it('are named for what they do, with their ids unchanged', () => {
    expect(BUILTIN_PRESETS.map((p) => [p.id, p.name])).toEqual([
      ['quiet', 'Quiet underline'],
      ['riso', 'Pink overprint'],
      ['archive', 'Struck through'],
      ['night', 'Yellow bleed'],
    ]);
  });
  it('apply on top of the style defaults', () => {
    const c = applyPreset(BUILTIN_PRESETS[1]!);
    expect(c.preset).toBe('riso');
    expect(c.marks).toMatchObject({ style: 'riso_overprint', misX: 3, misY: 1.8, padX: 0.12 });
  });
  it('a riso preset saved before the full controls still reads its offset', () => {
    const c = applyPreset({
      id: 'user-old',
      name: 'Old',
      description: '',
      marks: { style: 'riso_overprint', offset: 6 },
      passages: { theme: 'hover_all' },
      builtin: false,
    });
    expect([c.marks.misX, c.marks.misY]).toEqual([6, 3.6]);
  });
});

describe('CSS variable output', () => {
  const base = MARK_DEFAULTS.block;
  const vars = (over: object, ctx = LIGHT_CONTEXT, style: MarkStyle = 'block') =>
    markParts(mark, { ...MARK_DEFAULTS[style], ...over }, ctx);

  it('writes padding, margin, border, shadow and skew', () => {
    const p = vars({
      padX: 0.5,
      padY: 0.25,
      marginX: 0.3,
      marginY: 0.1,
      borderWidth: 2,
      borderStyle: 'dashed',
      shadow: 6,
      skew: -8,
    });
    expect(p.vars).toMatchObject({
      '--fx-padx': '0.5em',
      '--fx-pady': '0.25em',
      '--fx-mgnx': '0.3em',
      '--fx-mgny': '0.1em',
      '--fx-bw': '2px',
      '--fx-bs': 'dashed',
      '--fx-skew': '-8deg',
    });
    expect(p.vars['--fx-shadow']).toContain('6px');
    expect(p.className).toContain('fx-mark--xf');
  });
  it('a border style of none draws no border', () => {
    expect(vars({ borderWidth: 3, borderStyle: 'none' }).vars['--fx-bw']).toBeUndefined();
  });
  it('misregistration, overprint and blend move a block fill to its own layer', () => {
    expect(markParts(mark, base, LIGHT_CONTEXT).className).not.toContain('fx-mark--layer');
    const p = vars({ misX: 4, misY: -2, misAngle: 3, overprint: true, blend: 'darken' });
    expect(p.className).toContain('fx-mark--layer');
    expect(p.className).toContain('fx-mark--over');
    expect(p.vars).toMatchObject({
      '--fx-mx': '4px',
      '--fx-my': '-2px',
      '--fx-mrot': '3deg',
      '--fx-lbm': 'darken',
    });
  });
  it('overprint takes the ground blend: multiply on light paper, screen on night', () => {
    expect(vars({ overprint: true }, LIGHT_CONTEXT).vars['--fx-lbm']).toBe('multiply');
    expect(vars({ overprint: true }, NIGHT_CONTEXT).vars['--fx-lbm']).toBe('screen');
  });
  it('"Keep text tidy" makes room for riso misregistration instead of capping it (D7)', () => {
    const tidy = vars({ misX: 9, misY: 7 }, LIGHT_CONTEXT, 'riso_overprint').vars;
    const loose = vars({ misX: 9, misY: 7, tidy: false }, LIGHT_CONTEXT, 'riso_overprint').vars;
    // the layer goes as far as it is told, with tidy on or off: no cap variables any more
    expect(tidy['--fx-dx']).toBe('9px');
    expect(tidy['--fx-dy']).toBe('7px');
    expect(tidy['--fx-clx']).toBeUndefined();
    expect(loose['--fx-clx']).toBeUndefined();
    // tidy reserves the horizontal room (what goes past the style's own 0.14em) and the line height
    expect(tidy['--fx-room-x']).toBe('max(0px, calc(9px - 0.14em))');
    expect(loose['--fx-room-x']).toBeUndefined();
    const r = { ...MARK_DEFAULTS.riso_overprint, misY: 7 };
    expect(markLeadingExtra(r, 18)).toBeGreaterThan(0.4);
    expect(markLeadingExtra({ ...r, tidy: false }, 18)).toBe(0);
    // the style's own default look costs nothing extra
    expect(markLeadingExtra(MARK_DEFAULTS.riso_overprint, 18)).toBe(0);
  });
  it('the ghost opacity slider sets the ghost opacity (D6); a floor only holds it up at the low end', () => {
    const op = (ghostOpacity: number, ground = LIGHT_CONTEXT) =>
      Number(vars({ ghostOpacity }, ground, 'strike_ghost').vars['--fx-ghost']);
    expect(op(1)).toBe(1);
    expect(op(0.8)).toBe(0.8);
    expect(op(0.6)).toBe(0.6);
    expect(op(0.5)).toBeGreaterThanOrEqual(0.5);
    expect(op(0.1)).toBeGreaterThan(0.1); // held up to the legible floor
    expect(op(0.1)).toBeLessThan(0.6); // ...which is low: most of the slider is free
    expect(op(1)).toBeGreaterThan(op(0.7));
    expect(vars({}, LIGHT_CONTEXT, 'strike_ghost').vars['--fx-cite']).toBe('#b91c1c');
  });
  it('tidy gives a shifted fill room on the line; loose does not', () => {
    expect(vars({ misX: -5 }).vars['--fx-room-x']).toBe('5px');
    expect(vars({ misX: -5, tidy: false }).vars['--fx-room-x']).toBeUndefined();
  });
  it('line styles print misregistration as an off-register echo, and bleed as a soft halo', () => {
    const p = vars({ misX: 3, misY: 1, bleed: 0.5 }, LIGHT_CONTEXT, 'underline');
    expect(p.vars['--fx-tshadow']).toMatch(/^3px 1px 0 #.*, 0 0 2.5px #/);
  });
  it('grain and roughness shape filled styles only', () => {
    const f = vars({ grain: 0.5, roughness: 0.5 });
    expect(f.vars['--fx-grain']).toContain('feTurbulence');
    expect(f.vars['--fx-rr']).toContain('/');
    const l = vars({ grain: 0.5, roughness: 0.5 }, LIGHT_CONTEXT, 'underline');
    expect(l.vars['--fx-grain']).toBeUndefined();
    expect(l.vars['--fx-rr']).toBeUndefined();
  });
  it('wobble and jitter differ per word and are the same on every render', () => {
    const e = { ...MARK_DEFAULTS.underline, wobble: 3, jitter: 4 };
    const a = markParts({ ...mark, index: 0 }, e, LIGHT_CONTEXT).vars;
    const b = markParts({ ...mark, index: 1 }, e, LIGHT_CONTEXT).vars;
    expect(a['--fx-wob']).not.toBe(b['--fx-wob']);
    expect(markParts({ ...mark, index: 0 }, e, LIGHT_CONTEXT).vars['--fx-jit']).toBe(a['--fx-jit']);
    expect(Math.abs(Number.parseFloat(a['--fx-wob']!))).toBeLessThanOrEqual(3);
  });
});

describe('line height follows the effect ("Keep text tidy")', () => {
  it('costs nothing at every style default', () => {
    for (const id of IDS)
      expect(markLeadingExtra(MARK_DEFAULTS[id])).toBe(
        id === 'cite_sup' || id === 'cite_sub' ? 0.2 : 0,
      );
  });
  it('grows with vertical padding, margin, border, shadow, wobble and jitter', () => {
    const b = MARK_DEFAULTS.block;
    expect(markLeadingExtra({ ...b, padY: 0.54 })).toBeCloseTo(1, 5);
    expect(markLeadingExtra({ ...b, marginY: 0.2 })).toBeCloseTo(0.4, 5);
    expect(markLeadingExtra({ ...b, borderWidth: 3 }, 18)).toBeGreaterThan(0.3);
    expect(markLeadingExtra({ ...b, shadow: 12 })).toBeGreaterThan(0.2);
    expect(markLeadingExtra({ ...b, wobble: 6 })).toBeGreaterThan(0.6);
    expect(markLeadingExtra({ ...b, jitter: 8 })).toBeGreaterThan(0.5);
  });
  it('is zero when tidy is off, so effects overlap on purpose', () => {
    expect(markLeadingExtra({ ...MARK_DEFAULTS.block, padY: 0.8, tidy: false })).toBe(0);
  });
  it('lands in the scope variables, with weight and spacing', () => {
    const s = effectScopeStyle({
      marks: { ...MARK_DEFAULTS.block, padY: 0.54 },
      text: { weight: 600, wordSpacing: 0.3, paragraphSpacing: 1, indent: 2 },
    });
    expect(Number(s['--fx-leading-bump'])).toBeCloseTo(1.1, 5);
    expect(s).toMatchObject({
      '--fx-word-gap': '0.3em',
      '--fx-weight': '600',
      '--fx-para-gap': '1em',
      '--fx-indent': '2em',
    });
  });
  it('MarkedText applies the text settings to its scope', () => {
    const { container } = render(
      <MarkedText
        text="The lantern hums."
        marks={[mark]}
        effect={MARK_DEFAULTS.block}
        textEffect={{ ...TEXT_DEFAULTS, weight: 700, wordSpacing: 0.4 }}
      />,
    );
    const scope = container.querySelector<HTMLElement>('.fx-scope')!;
    expect(scope.style.getPropertyValue('--fx-weight')).toBe('700');
    expect(scope.style.getPropertyValue('--fx-word-gap')).toBe('0.4em');
  });
});

describe('sentenceContext', () => {
  const text =
    'The tide kept the road. "Rain on glass," she said.\nA lantern hums! Is it night? Yes…';
  const at = (w: string, from = 0) => {
    const i = text.indexOf(w, from);
    return { start: i, end: i + w.length };
  };
  const marks: MarkLike[] = [
    { ...at('road'), original: 'path', current: 'road', index: 2, source: 'Harbour Letters · #3' },
    { ...at('tide'), original: 'sea', current: 'tide', index: 0 },
    { ...at('Rain'), original: 'Snow', current: 'Rain', index: 1, source: 'Salt Atlas · #1' },
    { ...at('night'), original: 'day', current: 'night', index: 3 },
  ];

  it('splits on . ! ? … and line breaks, keeping quotes with their sentence', () => {
    expect(sentenceSpans(text).map((s) => text.slice(s.start, s.end))).toEqual([
      'The tide kept the road.',
      '"Rain on glass," she said.',
      'A lantern hums!',
      'Is it night?',
      'Yes…',
    ]);
  });
  it('lists each sentence with its citations in reading order', () => {
    const ctx = sentenceContext({ text, marks });
    expect(ctx).toHaveLength(5);
    expect(ctx[0]).toEqual({
      index: 0,
      start: 0,
      end: 23,
      text: 'The tide kept the road.',
      citations: [
        { number: 1, original: 'sea', replacement: 'tide', start: 4, end: 8 },
        {
          number: 3,
          original: 'path',
          replacement: 'road',
          source: 'Harbour Letters · #3',
          start: 18,
          end: 22,
        },
      ],
    });
    expect(ctx[1]!.citations).toEqual([
      {
        number: 2,
        original: 'Snow',
        replacement: 'Rain',
        source: 'Salt Atlas · #1',
        start: 25,
        end: 29,
      },
    ]);
    expect(ctx[2]!.citations).toEqual([]);
    expect(ctx[3]!.citations.map((c) => c.number)).toEqual([4]);
    expect(ctx[4]!.citations).toEqual([]);
  });
  it('reads marks relative to the page base, and ignores marks outside the text', () => {
    const base = 1000;
    const ctx = sentenceContext({
      text: 'One two. Three four.',
      base,
      marks: [
        { start: base + 9, end: base + 14, original: 'a', current: 'Three', index: 4 },
        { start: base + 500, end: base + 504, original: 'b', current: 'far', index: 5 },
        { start: 3, end: 6, original: 'c', current: 'x', index: 6 },
      ],
    });
    expect(ctx.map((s) => s.citations.map((c) => c.number))).toEqual([[], [5]]);
  });
  it('handles an empty text and a text with no terminator', () => {
    expect(sentenceContext({ text: '', marks: [] })).toEqual([]);
    expect(sentenceContext({ text: 'no stop', marks: [] }).map((s) => s.text)).toEqual(['no stop']);
  });
});

describe('citationRange', () => {
  it('folds consecutive numbers into a range and lists the rest', () => {
    expect(citationRange([3])).toBe('3');
    expect(citationRange([1, 2])).toBe('1, 2');
    expect(citationRange([1, 2, 3])).toBe('1–3');
    expect(citationRange([5, 1, 2, 3, 9])).toBe('1–3, 5, 9');
    expect(citationRange([4, 4, 5, 6, 7])).toBe('4–7');
  });
});
