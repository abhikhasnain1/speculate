import { beforeEach, describe, expect, it } from 'vitest';
import { contrast } from '../../../src/ui/color';
import { lightTokens, nightTokens } from '../../../src/ui/tokens';
import {
  AXIS_PRESETS,
  DEFAULT_APPEARANCE,
  GRADIENT_PRESETS,
  axisNote,
  gradientNote,
  pointsNote,
  shapeNote,
  type AppearanceContext,
  MARKER_SHAPES,
  STATE_PRESETS,
  cleanHex,
  isDefaultAppearance,
  resolveStyle,
  sampleStops,
  sanitiseAppearance,
  type MapAppearance,
  type MapTheme,
} from '../../../src/features/observe/lib/appearance';
import {
  RANK_RAMP,
  markerTextColour,
  rampAt,
  rankColour,
  rankGradientCss,
} from '../../../src/features/observe/lib/palette';
import { axisGradientCss, axisTint } from '../../../src/features/observe/lib/axis3d';
import { shapePath } from '../../../src/features/observe/components/ResultMarker';
import { STORE_KEY, resetObserveStore, useObserveStore } from '../../../src/features/observe/store';

const THEMES: [MapTheme, Record<string, string>][] = [
  ['light', lightTokens],
  ['night', nightTokens],
];

describe('the gradient ramp', () => {
  it('the built-in blue preset is the original ramp, in both themes', () => {
    for (const [theme] of THEMES) {
      const blue = resolveStyle({ ...DEFAULT_APPEARANCE, gradient: 'blue' }, theme);
      expect(blue.stops).toEqual([...RANK_RAMP[theme]]);
    }
  });
  it('sampleStops keeps both ends and gives the number asked for', () => {
    const s = sampleStops(['#000000', '#ffffff'], 5);
    expect(s).toHaveLength(5);
    expect(s[0]).toBe('#000000');
    expect(s[4]).toBe('#ffffff');
    expect(s[2]).toBe('#808080');
    expect(sampleStops(['#123456'], 3)).toEqual(['#123456', '#123456', '#123456']);
  });
  it('rampAt and rankColour follow a given gradient, and the default without one', () => {
    const stops = ['#000000', '#ffffff'];
    expect(rampAt(0, 'light', stops)).toBe('#000000');
    expect(rampAt(1, 'light', stops)).toBe('#ffffff');
    expect(rankColour(1, 5, 'light', stops)).toBe('#000000');
    expect(rankColour(5, 5, 'light', stops)).toBe('#ffffff');
    expect(rankColour(3, 5, 'night')).toBe(rampAt(0.5, 'night'));
    expect(rankGradientCss('light', stops)).toBe('linear-gradient(90deg, #000000, #ffffff)');
    expect(rankGradientCss('night')).toContain(RANK_RAMP.night[0]);
  });
  it('the CSS custom properties carry the six resolved steps and only the colours that are set', () => {
    const s = resolveStyle({ ...DEFAULT_APPEARANCE, gradient: 'ember', hover: '#112233' }, 'light');
    expect(Object.keys(s.cssVars).filter((k) => k.startsWith('--obs-rank-'))).toHaveLength(6);
    expect(s.cssVars['--obs-rank-1']).toBe(s.stops[0]);
    expect(s.cssVars['--obs-hover']).toBe('#112233');
    expect('--obs-sel' in s.cssVars).toBe(false);
    expect('--obs-plain' in s.cssVars).toBe(false);
  });
  it('a custom gradient runs between the two chosen colours in both themes', () => {
    const a: MapAppearance = {
      ...DEFAULT_APPEARANCE,
      gradient: 'custom',
      customGradient: { best: '#112233', last: '#ddeeff' },
    };
    for (const [theme] of THEMES) {
      const s = resolveStyle(a, theme);
      expect(s.stops[0]).toBe('#112233');
      expect(s.stops[5]).toBe('#ddeeff');
    }
  });
});

describe('gradient presets look right in both themes', () => {
  it('there are 6 to 8 presets, with unique ids', () => {
    expect(GRADIENT_PRESETS.length).toBeGreaterThanOrEqual(6);
    expect(GRADIENT_PRESETS.length).toBeLessThanOrEqual(8);
    expect(new Set(GRADIENT_PRESETS.map((p) => p.id)).size).toBe(GRADIENT_PRESETS.length);
  });
  for (const [theme, tk] of THEMES) {
    for (const p of GRADIENT_PRESETS) {
      it(`${p.id} (${theme}): best is the most prominent, steps are ordered, the faintest clears 2:1`, () => {
        const stops = sampleStops(p[theme], 6);
        const c = stops.map((h) => contrast(h, tk.sheet!));
        for (let i = 1; i < c.length; i++)
          expect(c[i]!, `${p.id} step ${i + 1} ${stops[i]}`).toBeLessThanOrEqual(c[i - 1]! + 0.05);
        expect(c[0]!).toBeGreaterThan(c[5]!);
        expect(c[5]!, `${p.id} last ${stops[5]}`).toBeGreaterThanOrEqual(2);
      });
      it(`${p.id} (${theme}): the number on every step reads at 4.5:1`, () => {
        for (let i = 0; i <= 30; i++) {
          const fill = rampAt(i / 30, theme, p[theme]);
          expect(contrast(markerTextColour(fill), fill), fill).toBeGreaterThanOrEqual(4.5);
        }
      });
    }
  }
  it('numbers stay legible on any custom gradient (black or white, whichever is better)', () => {
    const ends = [
      '#000000',
      '#ffffff',
      '#ff0000',
      '#00ff00',
      '#0000ff',
      '#777777',
      '#808000',
      '#ffff00',
    ];
    for (const a of ends)
      for (const b of ends)
        for (let i = 0; i <= 10; i++) {
          const fill = rampAt(i / 10, 'light', [a, b]);
          expect(
            contrast(markerTextColour(fill), fill),
            `${a} to ${b} at ${i}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
  });
});

describe('axis, hover and selection presets', () => {
  it('axis ends and state colours are visible on both surfaces', () => {
    for (const [, tk] of THEMES) {
      for (const p of AXIS_PRESETS) {
        expect(contrast(p.negative, tk.sheet!), `${p.id} low`).toBeGreaterThanOrEqual(2);
        expect(contrast(p.positive, tk.sheet!), `${p.id} high`).toBeGreaterThanOrEqual(2);
      }
      for (const s of STATE_PRESETS)
        expect(contrast(s.hex, tk.sheet!), `${s.name}`).toBeGreaterThanOrEqual(3);
    }
  });
  it('axisTint and axisGradientCss use the ends given, and the original ones without', () => {
    const ends = { negative: '#000000', positive: '#ffffff' };
    expect(axisTint(0, 0, 1, '#808080', ends)).toBe('#000000');
    expect(axisTint(1, 0, 1, '#808080', ends)).toBe('#ffffff');
    expect(axisTint(0, 0, 1, '#808080')).toBe('#00838a');
    expect(axisGradientCss(ends)).toBe('linear-gradient(90deg, #000000, var(--ink-3), #ffffff)');
    expect(axisGradientCss()).toContain('#00838a');
  });
});

describe('marker shapes', () => {
  it('every shape draws a closed path around its centre', () => {
    for (const s of MARKER_SHAPES) {
      const d = shapePath(s, 50, 40, 10);
      expect(d.startsWith('M')).toBe(true);
      const nums = [...d.matchAll(/-?\d+(\.\d+)?/g)].map((m) => Number(m[0]));
      expect(nums.length).toBeGreaterThan(4);
      expect(nums.every(Number.isFinite)).toBe(true);
    }
    expect(shapePath('square', 0, 0, 10)).toContain('-9.5');
  });
});

describe('the sanitiser', () => {
  it('anything that is not an object gives the defaults', () => {
    for (const bad of [null, undefined, 3, 'x', [], true])
      expect(sanitiseAppearance(bad)).toEqual(DEFAULT_APPEARANCE);
  });
  it('keeps good values and normalises colours', () => {
    const a = sanitiseAppearance({
      gradient: 'forest',
      axis: 'custom',
      customAxis: { negative: '#ABC', positive: ' #FF0000 ' },
      shape: 'diamond',
      hover: '#00FF00',
      selected: null,
      plain: '#123456',
    });
    expect(a.gradient).toBe('forest');
    expect(a.axis).toBe('custom');
    expect(a.customAxis).toEqual({ negative: '#aabbcc', positive: '#ff0000' });
    expect(a.shape).toBe('diamond');
    expect(a.hover).toBe('#00ff00');
    expect(a.selected).toBeNull();
    expect(a.plain).toBe('#123456');
  });
  it('drops unknown ids, shapes and bad colours', () => {
    const a = sanitiseAppearance({
      gradient: 'nope',
      axis: 5,
      shape: 'blob',
      hover: 'red',
      selected: 'url(javascript:1)',
      plain: '#12',
      customGradient: { best: 'x', last: 7 },
      customAxis: 'no',
    });
    expect(a).toEqual(DEFAULT_APPEARANCE);
  });
  it('cleanHex only accepts hex colours', () => {
    expect(cleanHex('#fff')).toBe('#ffffff');
    expect(cleanHex('ffffff')).toBeNull();
    expect(cleanHex('#ggg000')).toBeNull();
    expect(cleanHex(12)).toBeNull();
  });
  it('isDefaultAppearance sees any change', () => {
    expect(isDefaultAppearance(DEFAULT_APPEARANCE)).toBe(true);
    expect(isDefaultAppearance({ ...DEFAULT_APPEARANCE, shape: 'ring' })).toBe(false);
  });
});

describe('the store: appearance and migration', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetObserveStore();
  });
  it('starts with the defaults and keeps changes, checked', () => {
    expect(useObserveStore.getState().appearance).toEqual(DEFAULT_APPEARANCE);
    useObserveStore.getState().setAppearance({ shape: 'hexagon', gradient: 'rose', hover: 'bad' });
    const a = useObserveStore.getState().appearance;
    expect(a.shape).toBe('hexagon');
    expect(a.gradient).toBe('rose');
    expect(a.hover).toBeNull();
    useObserveStore.getState().resetAppearance();
    expect(useObserveStore.getState().appearance).toEqual(DEFAULT_APPEARANCE);
  });
  it('writes the appearance to storage at version 3 (the session came in version 3)', () => {
    useObserveStore.getState().setAppearance({ shape: 'square' });
    const raw = JSON.parse(window.localStorage.getItem(STORE_KEY)!);
    expect(raw.version).toBe(3);
    expect(raw.state.appearance.shape).toBe('square');
  });
  it('a version 1 store (no appearance) loads with the defaults and keeps its other settings', async () => {
    window.localStorage.setItem(
      STORE_KEY,
      JSON.stringify({
        version: 1,
        state: { cells: [], recents: {}, colourBy: 'source', showOverlap: true },
      }),
    );
    await useObserveStore.persist.rehydrate();
    const s = useObserveStore.getState();
    expect(s.appearance).toEqual(DEFAULT_APPEARANCE);
    expect(s.colourBy).toBe('source');
    expect(s.showOverlap).toBe(true);
  });
  it('a damaged stored appearance is cleaned on load', async () => {
    window.localStorage.setItem(
      STORE_KEY,
      JSON.stringify({
        version: 2,
        state: {
          appearance: {
            gradient: 'violet',
            shape: 'blob',
            hover: 'javascript:alert(1)',
            plain: '#abcdef',
          },
        },
      }),
    );
    await useObserveStore.persist.rehydrate();
    const a = useObserveStore.getState().appearance;
    expect(a.gradient).toBe('violet');
    expect(a.shape).toBe('circle');
    expect(a.hover).toBeNull();
    expect(a.plain).toBe('#abcdef');
  });
});

describe('the panel says what each setting colours and when', () => {
  const base: AppearanceContext = {
    view: '3d',
    hasResults: false,
    axisSearch: false,
    colourLabel: null,
  };
  it('Result gradient needs results and Colour by rank', () => {
    expect(gradientNote(base)).toMatchObject({ showing: false });
    expect(gradientNote(base).state).toBe('Run a search to see it.');
    expect(gradientNote(base).what).toMatch(/by rank/);
    expect(gradientNote({ ...base, hasResults: true })).toMatchObject({ showing: true });
    const over = gradientNote({ ...base, hasResults: true, colourLabel: 'gender' });
    expect(over.showing).toBe(false);
    expect(over.state).toMatch(/Colour by is set to gender/);
  });
  it('Axis colours need an axis search, the 3D map and Colour by rank', () => {
    expect(axisNote(base).state).toMatch(/Run an Axis search/);
    const axis = { ...base, hasResults: true, axisSearch: true };
    expect(axisNote(axis)).toMatchObject({ showing: true });
    expect(axisNote({ ...axis, view: '2d' }).state).toMatch(/Switch to 3D/);
    expect(axisNote({ ...axis, colourLabel: 'source' }).state).toMatch(/set to source/);
  });
  it('shape and plain points', () => {
    expect(shapeNote(base).showing).toBe(false);
    expect(shapeNote({ ...base, hasResults: true }).showing).toBe(true);
    expect(pointsNote(base).showing).toBe(true);
    expect(pointsNote({ ...base, colourLabel: 'year' }).showing).toBe(false);
  });
});
