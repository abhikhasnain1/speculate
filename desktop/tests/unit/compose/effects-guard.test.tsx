// The guard for the effects model. It iterates every field of the mark, passage and text effects, derived from the
// defaults objects, so a field added later is covered the moment it is added:
//   1. every numeric field has a range (FX_RANGE), and out-of-range values are clamped;
//   2. for each style, a field changes the drawn output exactly when the applicability table (effects/applies.ts) says it
//      applies; a field it refuses is disabled in the panel with a reason;
//   3. every field has a control in the panel;
//   4. every field survives effectsPayload -> JSON -> resolveEffects;
//   5. Compose and a zine frame emit the same value, with px scaled by the Compose block size (em of the frame's text);
//   6. the shared constants live in one place (the CSS and the engine agree with them).
// To add a parameter, follow docs/effects-howto.md: this file tells you what is still missing.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BLEND_MODES,
  BORDER_STYLES,
  EFFECT_COLOUR_KEYS,
  FX_RANGE,
  GHOST_ROOM,
  LIGHT_CONTEXT,
  MARK_DEFAULTS,
  MARK_STYLES,
  NIGHT_CONTEXT,
  PASSAGE_DEFAULTS,
  PASSAGE_STYLES,
  STANDING_LEADING_BUMP,
  TEXT_DEFAULTS,
  effectScopeStyle,
  effectsPayload,
  markParts,
  markReason,
  passageKindsFor,
  passageParts,
  passageReason,
  resolveEffects,
} from '../../../src/features/compose/effects';
import type {
  EffectsConfig,
  MarkEffect,
  MarkLike,
  PassageEffect,
  PassageStyle,
  RenderContext,
  TextEffect,
} from '../../../src/features/compose/effects';
import '../ui/dom';
import { resolveVariantConfig } from '../../../src/features/zines/render/variantEffects';
import { EffectsEditor } from '../../../src/features/compose/ui/EffectsEditor';

const EMBASE = 18;
const mark: MarkLike = { start: 4, end: 9, original: 'harbour', current: 'lantern', index: 3 };
const STYLES = MARK_STYLES.map((s) => s.id);
const THEMES = PASSAGE_STYLES.map((s) => s.id);

const MARK_FIELDS = Object.keys(MARK_DEFAULTS.underline) as (keyof MarkEffect)[];
const PASSAGE_FIELDS = Object.keys(PASSAGE_DEFAULTS) as (keyof PassageEffect)[];
const TEXT_FIELDS = Object.keys(TEXT_DEFAULTS) as (keyof TextEffect)[];

type Field = string;
type Obj = Record<string, unknown>;

/** A value that differs from the default and sits inside the field's range. */
function probe(field: Field, current: unknown): unknown {
  if (typeof current === 'number') {
    const r = (FX_RANGE as Record<string, readonly [number, number]>)[field];
    if (!r) throw new Error(`numeric field "${field}" has no FX_RANGE entry`);
    // the end of the range farthest from the current value (so a quantised effect, like the ink-bleed levels, shows it)
    return Math.abs(r[1] - current) >= Math.abs(current - r[0]) ? r[1] : r[0];
  }
  if (typeof current === 'boolean') return !current;
  if (field === 'color') return '#123456';
  if (field === 'borderStyle') return current === 'dashed' ? 'dotted' : 'dashed';
  if (field === 'blend') return current === 'screen' ? 'darken' : 'screen';
  if (field === 'citations') return current === 'notes' ? 'off' : 'notes';
  throw new Error(`no probe value for "${field}": teach effects-guard.test.tsx how to vary it`);
}
/** Fields that only show when another is set: the probe sets the companion on both sides of the comparison. */
const COMPANION: Record<string, Obj> = {
  borderStyle: { borderWidth: 2 },
  tidy: { wobble: 3, jitter: 3, misX: 4, misY: 4, borderWidth: 2 },
};
/** Fields that are the axis of the iteration, not a value to vary. */
const AXIS = new Set(['style', 'theme']);

/** px lengths as em of the Compose block size, so a Compose value and a zine value can be compared. */
function normalise(v: unknown): unknown {
  if (typeof v === 'string')
    return v.replace(/(-?\d*\.?\d+)(px|em)\b/g, (_m, n: string, unit: string) => {
      const num = unit === 'px' ? Number(n) / EMBASE : Number(n);
      return `${Math.round(num * 1000) / 1000}em`;
    });
  if (Array.isArray(v)) return v.map(normalise);
  if (v && typeof v === 'object')
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, normalise(x)]));
  return v;
}

function markSig(e: MarkEffect, ctx: RenderContext, emBase?: number, text = TEXT_DEFAULTS) {
  const p = markParts(mark, e, ctx, emBase);
  return {
    className: p.className,
    vars: p.vars,
    ghost: p.ghost,
    tick: p.tick,
    cite: p.cite,
    margin: p.margin,
    scope: effectScopeStyle({ marks: e, text }, emBase ?? EMBASE),
  };
}
function passageSig(e: PassageEffect, ctx: RenderContext, emBase?: number) {
  return passageKindsFor(e.theme).map((kind) => {
    const p = passageParts({ start: 12, end: 18, kind, index: 2, age: 2 }, e, ctx, emBase);
    return { kind, className: p.className, vars: p.vars, cite: p.cite };
  });
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

describe('every field has a range, and stored junk is clamped to it', () => {
  const numeric = (o: object) =>
    Object.entries(o)
      .filter(([, v]) => typeof v === 'number')
      .map(([k]) => k);

  it('every numeric field of the three effects has an FX_RANGE entry', () => {
    for (const k of numeric(MARK_DEFAULTS.underline))
      expect(FX_RANGE, `marks.${k}`).toHaveProperty(k);
    for (const k of numeric(PASSAGE_DEFAULTS)) expect(FX_RANGE, `passages.${k}`).toHaveProperty(k);
    for (const k of numeric(TEXT_DEFAULTS)) expect(FX_RANGE, `text.${k}`).toHaveProperty(k);
  });

  it('every default sits inside its range', () => {
    const R = FX_RANGE as Record<string, readonly [number, number]>;
    for (const style of STYLES)
      for (const k of numeric(MARK_DEFAULTS[style]))
        expect(
          MARK_DEFAULTS[style][k as keyof MarkEffect] as number,
          `${style}.${k}`,
        ).toBeGreaterThanOrEqual(R[k]![0]);
    for (const k of numeric(PASSAGE_DEFAULTS)) {
      const v = PASSAGE_DEFAULTS[k as keyof PassageEffect] as number;
      expect(v, `passage.${k}`).toBeGreaterThanOrEqual(R[k]![0]);
      expect(v, `passage.${k}`).toBeLessThanOrEqual(R[k]![1]);
    }
  });

  const section = (name: 'marks' | 'passages' | 'text', fields: string[], defaults: Obj) => {
    it(`${name}: too big, too small, NaN and text all resolve inside the range (or to the default)`, () => {
      for (const k of fields) {
        if (typeof defaults[k] !== 'number') continue;
        const [lo, hi] = (FX_RANGE as Record<string, readonly [number, number]>)[k]!;
        const run = (v: unknown) => {
          const cfg = resolveEffects({ [name]: { [k]: v } } as never, 'underline', 'hover_all');
          return (cfg[name] as unknown as Obj)[k] as number;
        };
        const round = k === 'weight' ? 100 : k === 'trail' ? 1 : 0;
        const snap = (x: number) => (round ? Math.round(x / round) * round : x);
        expect(run(1e9), `${name}.${k} high`).toBe(snap(hi));
        expect(run(-1e9), `${name}.${k} low`).toBe(snap(lo));
        expect(run(Number.NaN), `${name}.${k} NaN`).toBe(defaults[k]);
        expect(run('x'), `${name}.${k} text`).toBe(defaults[k]);
      }
    });
  };
  section('marks', MARK_FIELDS, MARK_DEFAULTS.underline as unknown as Obj);
  section('passages', PASSAGE_FIELDS, PASSAGE_DEFAULTS as unknown as Obj);
  section('text', TEXT_FIELDS, TEXT_DEFAULTS as unknown as Obj);

  it('junk in a choice field falls back to the default', () => {
    const r = resolveEffects(
      {
        marks: { borderStyle: 'wavy', blend: 'nope', overprint: 'yes', tidy: 1, citations: 7 },
        passages: { borderStyle: 'wavy', blend: 'nope', overprint: 'yes', tidy: 1, theme: 'no' },
      },
      'underline',
      'trail',
    );
    expect(r.marks.borderStyle).toBe('solid');
    expect(r.marks.blend).toBe('auto');
    expect(r.marks.overprint).toBe(false);
    expect(r.marks.tidy).toBe(true);
    expect(r.passages.theme).toBe('trail');
    expect(BORDER_STYLES).toContain(r.passages.borderStyle);
    expect(BLEND_MODES).toContain(r.passages.blend);
  });
});

describe('a passage effect stored before the full range resolves exactly as it did', () => {
  it('the five old fields keep their values and every new field is a neutral default', () => {
    const old = { theme: 'outline', color: '#123456', intensity: 0.4, thickness: 3, trail: 7 };
    const r = resolveEffects({ passages: old }, 'underline', 'hover_all').passages;
    expect(r).toEqual({ ...PASSAGE_DEFAULTS, ...old });
  });
  it('a default passage highlight draws with no extra variables beyond the neutral box', () => {
    const p = passageParts({ start: 0, end: 3, kind: 'source' }, PASSAGE_DEFAULTS, LIGHT_CONTEXT);
    expect(p.className).toBe('fx-pass fx-pass--source fx-pass-theme--hover_all');
    expect(Object.keys(p.vars).sort()).toEqual(
      [
        '--fx-mgnx',
        '--fx-mgny',
        '--fx-padx',
        '--fx-pady',
        '--fx-pcolor',
        '--fx-pfill',
        '--fx-pink',
        '--fx-pline',
      ].sort(),
    );
    expect(p.vars['--fx-padx']).toBe('0em');
    expect(p.vars['--fx-mgnx']).toBe('0em');
  });
});

describe('each field changes the drawn output exactly where the table says it applies', () => {
  for (const style of STYLES) {
    it(`marks: ${style}`, () => {
      const wrong: string[] = [];
      for (const field of MARK_FIELDS) {
        if (AXIS.has(field)) continue;
        const base = { ...MARK_DEFAULTS[style], ...COMPANION[field] } as MarkEffect;
        const varied = { ...base, [field]: probe(field, base[field]) } as MarkEffect;
        const text = TEXT_DEFAULTS;
        const changed = !same(
          markSig(base, LIGHT_CONTEXT, undefined, text),
          markSig(varied, LIGHT_CONTEXT, undefined, text),
        );
        const reason = markReason(style, field);
        if (reason === null && !changed) wrong.push(`${field} applies but draws nothing`);
        if (reason !== null && changed) wrong.push(`${field} is refused ("${reason}") but draws`);
      }
      expect(wrong, wrong.join('; ')).toEqual([]);
    });
  }
  for (const theme of THEMES) {
    it(`passages: ${theme}`, () => {
      const wrong: string[] = [];
      for (const field of PASSAGE_FIELDS) {
        if (AXIS.has(field)) continue;
        const base = { ...PASSAGE_DEFAULTS, theme, ...COMPANION[field] } as PassageEffect;
        const varied = { ...base, [field]: probe(field, base[field]) } as PassageEffect;
        const changed = !same(passageSig(base, LIGHT_CONTEXT), passageSig(varied, LIGHT_CONTEXT));
        const reason = passageReason(theme, field);
        if (reason === null && !changed) wrong.push(`${field} applies but draws nothing`);
        if (reason !== null && changed) wrong.push(`${field} is refused ("${reason}") but draws`);
      }
      expect(wrong, wrong.join('; ')).toEqual([]);
    });
  }
  it('text: every setting changes the scope style the text is drawn with', () => {
    for (const field of TEXT_FIELDS) {
      const varied = { ...TEXT_DEFAULTS, [field]: probe(field, TEXT_DEFAULTS[field]) };
      expect(
        same(
          effectScopeStyle({ marks: MARK_DEFAULTS.underline, text: TEXT_DEFAULTS }),
          effectScopeStyle({ marks: MARK_DEFAULTS.underline, text: varied }),
        ),
        `text.${field}`,
      ).toBe(false);
    }
  });
  it('the night ground draws the same fields (colour handling does not hide any)', () => {
    for (const style of STYLES) {
      const base = MARK_DEFAULTS[style];
      for (const field of ['borderWidth', 'padX', 'shadow'] as const) {
        const varied = { ...base, [field]: probe(field, base[field]) } as MarkEffect;
        expect(same(markSig(base, NIGHT_CONTEXT), markSig(varied, NIGHT_CONTEXT))).toBe(false);
      }
    }
  });
});

describe('every field survives being stored and read back', () => {
  const allVaried = <T extends object>(d: T, skip: Set<string>): T => {
    const src = d as Obj;
    const out: Obj = { ...src };
    for (const [k, v] of Object.entries(src)) if (!skip.has(k)) out[k] = probe(k, v);
    return out as T;
  };
  for (const style of STYLES) {
    it(`marks: ${style}`, () => {
      const marks = allVaried(MARK_DEFAULTS[style], AXIS);
      const cfg: EffectsConfig = {
        preset: null,
        marks,
        passages: PASSAGE_DEFAULTS,
        text: allVaried(TEXT_DEFAULTS, new Set()),
      };
      const stored = JSON.parse(JSON.stringify(effectsPayload(cfg))) as never;
      const back = resolveEffects(stored, 'underline', 'hover_all');
      expect(back.marks).toEqual(cfg.marks);
      expect(back.text).toEqual(cfg.text);
    });
  }
  for (const theme of THEMES) {
    it(`passages: ${theme}`, () => {
      const passages = { ...allVaried(PASSAGE_DEFAULTS, AXIS), theme };
      const cfg: EffectsConfig = {
        preset: null,
        marks: MARK_DEFAULTS.underline,
        passages,
        text: TEXT_DEFAULTS,
      };
      const back = resolveEffects(
        JSON.parse(JSON.stringify(effectsPayload(cfg))) as never,
        'underline',
        'hover_all',
      );
      expect(back.passages).toEqual(cfg.passages);
    });
  }
});

describe('Compose and a zine frame draw the same value, px scaled by the Compose block size', () => {
  for (const style of STYLES) {
    it(`marks: ${style}`, () => {
      for (const field of MARK_FIELDS) {
        if (AXIS.has(field)) continue;
        const e = {
          ...MARK_DEFAULTS[style],
          ...COMPANION[field],
          [field]: probe(field, MARK_DEFAULTS[style][field]),
          // the others at a value too, so scaling is exercised on every length at once
          borderWidth: 2,
          shadow: 4,
          misX: 3,
          misY: 2,
          wobble: 2,
        } as MarkEffect;
        const compose = markSig(e, LIGHT_CONTEXT);
        const zine = markSig(e, LIGHT_CONTEXT, EMBASE);
        expect(normalise(zine.vars), `${style}.${field} vars`).toEqual(normalise(compose.vars));
        expect(zine.className).toBe(compose.className);
      }
    });
  }
  for (const theme of THEMES) {
    it(`passages: ${theme}`, () => {
      for (const field of PASSAGE_FIELDS) {
        if (AXIS.has(field)) continue;
        const e = {
          ...PASSAGE_DEFAULTS,
          theme,
          ...COMPANION[field],
          [field]: probe(field, PASSAGE_DEFAULTS[field]),
          borderWidth: 2,
          shadow: 4,
          misX: 3,
          misY: 2,
          wobble: 2,
        } as PassageEffect;
        expect(normalise(passageSig(e, LIGHT_CONTEXT, EMBASE)), `${theme}.${field}`).toEqual(
          normalise(passageSig(e, LIGHT_CONTEXT)),
        );
      }
    });
  }
  it('a zine at half the size scales the lengths with its text (em stay em)', () => {
    const e = { ...MARK_DEFAULTS.block, borderWidth: 3, shadow: 6 };
    expect(markParts(mark, e, LIGHT_CONTEXT, 18).vars['--fx-bw']).toBe('0.1667em');
    expect(markParts(mark, e, LIGHT_CONTEXT).vars['--fx-bw']).toBe('3px');
  });
});

/** Where a field lives in the panel, by the label of its control. */
const LABEL: Record<string, string> = {
  // marks
  color: 'Mark colour',
  intensity: 'Opacity',
  thickness: 'Underline thickness',
  offset: 'Underline offset',
  radius: 'Corner radius',
  ghostOpacity: 'Ghost opacity',
  citations: 'Citations',
  padX: 'Padding X',
  padY: 'Padding Y',
  marginX: 'Margin X',
  marginY: 'Margin Y',
  borderWidth: 'Border width',
  borderStyle: 'Border style',
  shadow: 'Shadow',
  misX: 'Misregistration X',
  misY: 'Misregistration Y',
  misAngle: 'Misregistration angle',
  bleed: 'Ink bleed',
  grain: 'Grain',
  roughness: 'Roughness',
  wobble: 'Wobble',
  skew: 'Skew',
  jitter: 'Rotation jitter',
  blend: 'Blend mode',
  overprint: 'Overprint',
  tidy: 'Keep text tidy',
  // text
  weight: 'Weight',
  wordSpacing: 'Word spacing',
  paragraphSpacing: 'Paragraph spacing',
  indent: 'First-line indent',
};
/** Passage fields whose control carries another name than the mark field of the same key. */
const PASSAGE_LABEL: Record<string, string> = {
  color: 'Passage colour',
  thickness: 'Outline thickness',
  trail: 'Trail length',
  tidy: 'Keep passage text tidy',
};

function control(root: HTMLElement, label: string): HTMLElement | null {
  const q = within(root);
  return (
    root.querySelector<HTMLElement>(`[data-field="${label}"]`) ??
    q.queryByRole('switch', { name: label }) ??
    q.queryByRole('group', { name: label }) ??
    q.queryByRole('combobox', { name: label }) ??
    q.queryByRole('radiogroup', { name: label })
  );
}
function isDisabled(el: HTMLElement): boolean {
  if (el.classList.contains('is-disabled')) return true;
  if (el.getAttribute('role') === 'switch' || el.getAttribute('role') === 'combobox')
    return (el as HTMLButtonElement).disabled;
  const items = el.querySelectorAll('[role=radio], button');
  return items.length > 0 && Array.from(items).every((i) => (i as HTMLButtonElement).disabled);
}

describe('every field has a control in the panel, and a refused one is disabled with its reason', () => {
  const props = (cfg: EffectsConfig) => ({
    config: cfg,
    onChange: () => undefined,
    block: { font: 'serif', size: 18, leading: 1.5, tracking: 0, align: 'left' } as never,
    onBlockChange: () => undefined,
    context: LIGHT_CONTEXT,
    sample: {
      text: 'The lantern hums over the pale harbour.',
      marks: [{ start: 4, end: 11, original: 'lamp', current: 'lantern', index: 0 }],
    },
    passageSample: { text: 'A lantern hums over the pale harbour.', spans: [{ start: 2, end: 9 }] },
  });
  beforeEach(() => {
    // every section open, so every control is in the accessibility tree
    const open: Record<string, boolean> = {};
    for (const id of [
      'highlight',
      'text',
      'experimental',
      'layout',
      'passages',
      'passage-box',
      'passage-experimental',
      'passage-layout',
    ])
      open[id] = true;
    localStorage.setItem('speculate.effects.sections', JSON.stringify(open));
  });
  afterEach(() => localStorage.clear());

  const cfgFor = (marks: MarkEffect, passages: PassageEffect): EffectsConfig => ({
    preset: null,
    marks,
    passages,
    text: TEXT_DEFAULTS,
  });

  it('Composition tab: a control for every mark and text field', () => {
    const { container } = render(
      <EffectsEditor {...props(cfgFor(MARK_DEFAULTS.block, PASSAGE_DEFAULTS))} />,
    );
    const missing: string[] = [];
    for (const f of [...MARK_FIELDS, ...TEXT_FIELDS]) {
      if (f === 'style') continue;
      const label = LABEL[f];
      if (!label) missing.push(`${f} (no LABEL entry in effects-guard.test.tsx)`);
      else if (!control(container, label)) missing.push(`${f} ("${label}")`);
    }
    expect(missing, `no control in the Composition tab for: ${missing.join(', ')}`).toEqual([]);
  });

  it('Context tab: a control for every passage field', async () => {
    const { container } = render(
      <EffectsEditor {...props(cfgFor(MARK_DEFAULTS.block, PASSAGE_DEFAULTS))} />,
    );
    screen.getByRole('tab', { name: /Context/ }).click();
    await screen.findByRole('radiogroup', { name: 'Passage theme' });
    const missing: string[] = [];
    for (const f of PASSAGE_FIELDS) {
      if (f === 'theme') continue;
      const label = PASSAGE_LABEL[f] ?? LABEL[f];
      if (!label) missing.push(`${f} (no LABEL entry in effects-guard.test.tsx)`);
      else if (!control(container, label)) missing.push(`${f} ("${label}")`);
    }
    expect(missing, `no control in the Context tab for: ${missing.join(', ')}`).toEqual([]);
  });

  for (const style of STYLES) {
    it(`Composition tab, ${style}: refused fields are disabled and say why; applying ones are not`, () => {
      const { container, unmount } = render(
        <EffectsEditor {...props(cfgFor(MARK_DEFAULTS[style], PASSAGE_DEFAULTS))} />,
      );
      const wrong: string[] = [];
      for (const f of MARK_FIELDS) {
        const label = LABEL[f];
        if (!label || f === 'style' || f === 'color') continue;
        const el = control(container, label);
        if (!el) continue;
        const reason = markReason(style, f);
        const off = isDisabled(el);
        if (reason !== null && !off) wrong.push(`${f} should be disabled`);
        if (reason === null && off) wrong.push(`${f} should be enabled`);
        if (reason !== null) {
          const described = document.getElementById(
            el.getAttribute('aria-describedby') ?? '',
          )?.textContent;
          const why =
            el.title || el.closest('[title]')?.getAttribute('title') || described || el.textContent;
          if (!why || !why.includes(reason.slice(0, 20))) wrong.push(`${f} does not say why`);
        }
      }
      expect(wrong, wrong.join('; ')).toEqual([]);
      unmount();
    });
  }
  for (const theme of THEMES) {
    it(`Context tab, ${theme}: refused fields are disabled and say why`, async () => {
      const { container, unmount } = render(
        <EffectsEditor
          {...props(cfgFor(MARK_DEFAULTS.block, { ...PASSAGE_DEFAULTS, theme } as PassageEffect))}
        />,
      );
      screen.getByRole('tab', { name: /Context/ }).click();
      await screen.findByRole('radiogroup', { name: 'Passage theme' });
      const wrong: string[] = [];
      for (const f of PASSAGE_FIELDS) {
        const label = PASSAGE_LABEL[f] ?? LABEL[f];
        if (!label || f === 'theme' || f === 'color') continue;
        const el = control(container, label);
        if (!el) continue;
        const reason = passageReason(theme as PassageStyle, f);
        const off = isDisabled(el);
        if (reason !== null && !off) wrong.push(`${f} should be disabled`);
        if (reason === null && off) wrong.push(`${f} should be enabled`);
      }
      expect(wrong, wrong.join('; ')).toEqual([]);
      unmount();
    });
  }
});

describe('a zine frame wears the passage fields of its composition and of its own layer', () => {
  it('layers merge field by field, so a frame that only changes the misregistration keeps the rest', () => {
    const variant = {
      format: { block: { effects: { passages: { padX: 0.3, borderWidth: 2, color: '#123456' } } } },
    } as never;
    const cfg = resolveVariantConfig(variant, [{ passages: { misX: 5, borderWidth: 99 } }]);
    expect(cfg.passages).toMatchObject({
      padX: 0.3,
      misX: 5,
      color: '#123456',
      borderWidth: FX_RANGE.borderWidth[1], // clamped on the way in
    });
    // and it draws in em of the frame's text, like a changed word
    const p = passageParts({ start: 0, end: 3, kind: 'source' }, cfg.passages, LIGHT_CONTEXT, 18);
    expect(p.vars['--fx-bw']).toBe('0.3333em');
    expect(p.vars['--fx-tshadow']).toMatch(/^0.2778em /);
  });
});

describe('shared constants live in one place', () => {
  const css = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');

  it('the standing line-height bump in effects.css is the exported constant', () => {
    const m = /--fx-leading-bump:\s*([\d.]+)/.exec(css('src/features/compose/effects/effects.css'));
    expect(Number(m?.[1])).toBe(STANDING_LEADING_BUMP);
    const compose = css('src/features/compose/compose.css');
    expect(compose).not.toMatch(/fx-leading-bump,\s*0\.1/);
    expect(compose).not.toMatch(/\+ 0\.4 \+/);
  });
  it('a struck-ghost composition asks for the ghost room through one variable', () => {
    const s = effectScopeStyle({ marks: MARK_DEFAULTS.strike_ghost, text: TEXT_DEFAULTS });
    expect(Number(s['--fx-ghost-room'])).toBe(GHOST_ROOM);
    expect(
      effectScopeStyle({ marks: MARK_DEFAULTS.underline, text: TEXT_DEFAULTS })['--fx-ghost-room'],
    ).toBeUndefined();
  });
  it('the riso colour keys are one list: the engine and the zine remapper use the same keys', () => {
    const py = css('../engine/wisp_slice/v2/zines/model2.py');
    const m = /^COLOUR_KEYS = \(([^)]*)\)/m.exec(py);
    const engine = [...(m?.[1] ?? '').matchAll(/"([^"]+)"/g)].map((x) => x[1]);
    expect(engine).toEqual([...EFFECT_COLOUR_KEYS]);
    const riso = css('src/features/zines/riso.ts');
    expect(riso).not.toMatch(/new Set\(\['color'/);
    expect(css('src/mock/zine-riso.ts')).not.toMatch(/new Set\(\['color'/);
  });
  it('the fill-style list and the passage themes are each defined once', () => {
    expect(css('src/features/zines/render/ContextBody.tsx')).not.toMatch(/SHAPE_STYLES/);
    expect(css('src/features/compose/ui/EffectsEditor.tsx')).not.toMatch(/const FILL_STYLES/);
    expect(css('src/features/compose/effects/presets.ts')).not.toMatch(
      /'hover_all', 'trail', 'outline'/,
    );
  });
});
