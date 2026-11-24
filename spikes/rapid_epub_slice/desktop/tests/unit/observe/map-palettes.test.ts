import { describe, expect, it } from 'vitest';
import { contrast } from '../../../src/ui/color';
import { lightTokens, nightTokens } from '../../../src/ui/tokens';
import {
  BACKGROUND_PRESETS,
  CATEGORY_PALETTES,
  CVD_SAFE_MIN,
  DEFAULT_BACKGROUND,
  DEFAULT_PALETTE,
  DEFICIENCIES,
  backgroundColour,
  backgroundsOf,
  colourDistance,
  isColourBlindSafe,
  lowestContrast,
  minDistance,
  paletteById,
  paletteColours,
  simulate,
  worstDistance,
  type PaletteTheme,
} from '../../../src/features/observe/lib/mapPalettes';
import {
  DEFAULT_APPEARANCE,
  backgroundNote,
  isDefaultAppearance,
  outlineNote,
  paletteNote,
  resolveStyle,
  sanitiseAppearance,
  type AppearanceContext,
} from '../../../src/features/observe/lib/appearance';
import {
  DEFAULT_CATEGORY_COLOURS,
  foldCategories,
  sourceColour,
  sourceLap,
  sourceSwatchCss,
  type CategoryEntry,
} from '../../../src/features/observe/lib/palette';
import { buildScheme } from '../../../src/features/observe/filters/colourScheme';

const THEMES: PaletteTheme[] = ['light', 'night'];
const tokens = { light: lightTokens, night: nightTokens };

describe('the category palettes', () => {
  it('the default is the riso inks, in the order sources have always taken them', () => {
    expect(DEFAULT_PALETTE).toBe('riso');
    expect(paletteColours('riso', 'light')).toEqual(DEFAULT_CATEGORY_COLOURS);
    expect(paletteColours('riso', 'night')).toEqual(DEFAULT_CATEGORY_COLOURS);
    expect(sourceColour(0)).toBe(DEFAULT_CATEGORY_COLOURS[0]);
    expect(paletteById('nonsense').id).toBe('riso');
    expect(paletteById(null).id).toBe('riso');
  });

  it('has a choice of palettes with distinct ids and enough colours', () => {
    expect(CATEGORY_PALETTES.length).toBeGreaterThanOrEqual(3);
    expect(new Set(CATEGORY_PALETTES.map((p) => p.id)).size).toBe(CATEGORY_PALETTES.length);
    for (const p of CATEGORY_PALETTES)
      for (const t of THEMES) {
        expect(p[t].length).toBeGreaterThanOrEqual(8);
        expect(new Set(p[t]).size).toBe(p[t].length);
      }
  });

  for (const theme of THEMES) {
    it(`every checked palette is 3:1 or better against every background and surface (${theme})`, () => {
      const surfaces = [
        ...backgroundsOf(theme),
        tokens[theme].sheet!,
        tokens[theme].bg!,
        tokens[theme].sunken!,
      ];
      for (const p of CATEGORY_PALETTES.filter((x) => x.checked))
        expect(lowestContrast(p[theme], surfaces), `${p.id} (${theme})`).toBeGreaterThanOrEqual(3);
    });
  }

  it('every colour is a #rrggbb hex', () => {
    for (const p of CATEGORY_PALETTES)
      for (const t of THEMES) for (const c of p[t]) expect(c).toMatch(/^#[0-9a-f]{6}$/);
  });

  for (const theme of THEMES) {
    it(`the colour-blind safe palette keeps every pair apart under protanopia, deuteranopia and tritanopia (${theme})`, () => {
      const safe = paletteById('safe')[theme];
      for (const kind of [null, ...DEFICIENCIES])
        expect(
          minDistance(safe, kind),
          `${kind ?? 'normal vision'} (${theme})`,
        ).toBeGreaterThanOrEqual(CVD_SAFE_MIN);
      expect(isColourBlindSafe(safe)).toBe(true);
      expect(worstDistance(safe)).toBeGreaterThanOrEqual(CVD_SAFE_MIN);
    });
  }

  it('the badge is measured, not claimed: only palettes that pass the distance test are flagged', () => {
    const flagged = CATEGORY_PALETTES.filter((p) => THEMES.every((t) => isColourBlindSafe(p[t])));
    expect(flagged.map((p) => p.id)).toContain('safe');
    expect(flagged.map((p) => p.id)).not.toContain('riso');
  });

  it('the colour-blind simulation behaves: grey stays grey, red and green collapse under deuteranopia', () => {
    const [r, g, b] = simulate('#808080', 'deuteranopia');
    expect(Math.abs(r - 128)).toBeLessThan(3);
    expect(Math.abs(g - 128)).toBeLessThan(3);
    expect(Math.abs(b - 128)).toBeLessThan(3);
    expect(colourDistance('#d00000', '#00a000')).toBeGreaterThan(
      colourDistance('#d00000', '#00a000', 'deuteranopia') + 20,
    );
    expect(colourDistance('#123456', '#123456')).toBe(0);
  });
});

describe('the backgrounds', () => {
  it('Default is first and follows the theme itself', () => {
    expect(BACKGROUND_PRESETS[0]!.id).toBe(DEFAULT_BACKGROUND);
    expect(backgroundColour(DEFAULT_BACKGROUND, 'light')).toBeNull();
    expect(backgroundColour('nope', 'night')).toBeNull();
    expect(backgroundColour('mist', 'light')).toBe('#eef2f6');
  });

  for (const theme of THEMES) {
    it(`the ink the map is read with stays readable on every background (${theme})`, () => {
      for (const bg of backgroundsOf(theme)) {
        expect(contrast(tokens[theme].ink!, bg)).toBeGreaterThanOrEqual(7);
        expect(contrast(tokens[theme]['ink-2']!, bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(tokens[theme]['ink-3']!, bg)).toBeGreaterThanOrEqual(3);
        expect(contrast(tokens[theme].focus!, bg)).toBeGreaterThanOrEqual(3);
      }
    });
  }
});

describe('the palette in the appearance', () => {
  it('is checked when stored: unknown ids fall back to the defaults', () => {
    const a = sanitiseAppearance({ palette: 'earth', background: 'mist', outline: '#C00000' });
    expect(a.palette).toBe('earth');
    expect(a.background).toBe('mist');
    expect(a.outline).toBe('#c00000');
    const bad = sanitiseAppearance({ palette: 'neon', background: 'lava', outline: 'red' });
    expect(bad.palette).toBe(DEFAULT_APPEARANCE.palette);
    expect(bad.background).toBe(DEFAULT_APPEARANCE.background);
    expect(bad.outline).toBeNull();
    expect(sanitiseAppearance({}).palette).toBe('riso');
    expect(sanitiseAppearance(null).outline).toBeNull();
  });

  it('the defaults are the old look, and a changed palette is not the default', () => {
    expect(isDefaultAppearance(DEFAULT_APPEARANCE)).toBe(true);
    expect(isDefaultAppearance({ ...DEFAULT_APPEARANCE, palette: 'safe' })).toBe(false);
    expect(isDefaultAppearance({ ...DEFAULT_APPEARANCE, background: 'paper' })).toBe(false);
    expect(isDefaultAppearance({ ...DEFAULT_APPEARANCE, outline: '#d6453d' })).toBe(false);
  });

  it('resolves for the theme that is showing: colours, background and outline, as CSS custom properties', () => {
    const plain = resolveStyle(DEFAULT_APPEARANCE, 'light');
    expect(plain.categories).toEqual(DEFAULT_CATEGORY_COLOURS);
    expect(plain.background).toBeNull();
    expect(plain.cssVars['--obs-bg']).toBeUndefined();
    expect(plain.cssVars['--obs-outline']).toBeUndefined();
    const set = { ...DEFAULT_APPEARANCE, palette: 'safe', background: 'mist', outline: '#d6453d' };
    const light = resolveStyle(set, 'light');
    const night = resolveStyle(set, 'night');
    expect(light.categories).toEqual(paletteById('safe').light);
    expect(night.categories).toEqual(paletteById('safe').night);
    expect(light.cssVars['--obs-bg']).toBe('#eef2f6');
    expect(night.cssVars['--obs-bg']).toBe('#0f1824');
    expect(light.cssVars['--obs-outline']).toBe('#d6453d');
  });

  it('says in plain words what each whole-map setting colours and when it shows', () => {
    const ctx = (p: Partial<AppearanceContext>): AppearanceContext => ({
      view: '3d',
      hasResults: false,
      axisSearch: false,
      colourLabel: null,
      ...p,
    });
    expect(paletteNote(ctx({})).showing).toBe(false);
    expect(paletteNote(ctx({})).state).toMatch(/Colour by is rank/);
    expect(paletteNote(ctx({ colourLabel: 'source' })).showing).toBe(true);
    expect(backgroundNote().showing).toBe(true);
    expect(outlineNote(ctx({ view: '3d' })).showing).toBe(false);
    expect(outlineNote(ctx({ view: '3d' })).state).toMatch(/Overview/);
    expect(outlineNote(ctx({ view: 'overview' })).showing).toBe(true);
    expect(outlineNote(ctx({ view: 'overview', regionColours: true })).showing).toBe(false);
  });
});

describe('palettes in the colouring code', () => {
  it('a palette gives the slots its own colours and starts over after its last', () => {
    const colours = paletteById('earth').light;
    expect(sourceColour(0, colours)).toBe(colours[0]);
    expect(sourceColour(colours.length, colours)).toBe(colours[0]);
    expect(sourceColour(-1, colours)).toBe(colours[colours.length - 1]);
    expect(sourceLap(colours.length - 1, colours.length)).toBe(0);
    expect(sourceLap(colours.length, colours.length)).toBe(1);
    expect(sourceSwatchCss(0, colours)).toBe(colours[0]);
    expect(sourceSwatchCss(colours.length, colours)).toContain('repeating-linear-gradient');
  });

  it('a short palette folds the rarest values into Other, so no colour is used for two values', () => {
    const entries: CategoryEntry[] = Array.from({ length: 12 }, (_, i) => ({
      value: `v${i}`,
      label: `V${i}`,
      role: 'value' as const,
      count: 100 - i,
    }));
    const eight = foldCategories(entries, 8);
    expect(eight).toHaveLength(8);
    expect(eight.at(-1)!.role).toBe('other');
    expect(foldCategories(entries)).toHaveLength(12);
  });

  it('a field scheme takes its colours from the chosen palette', () => {
    const facets = {
      db_id: 'd',
      fields: [
        {
          key: 'authors',
          label: 'Author',
          kind: 'text',
          multi: false,
          values: ['A', 'B', 'C'].map((v, i) => ({
            value: v,
            label: v,
            role: 'value',
            passages: 10 - i,
            sources: 1,
            source_ids: [`s${i}`],
          })),
        },
      ],
      sources: [],
    } as never;
    const riso = buildScheme(facets, 'authors', 'light')!;
    const safe = buildScheme(facets, 'authors', 'light', paletteById('safe').light)!;
    expect(riso.entries[0]!.colour).toBe(DEFAULT_CATEGORY_COLOURS[0]);
    expect(safe.entries.map((e) => e.colour)).toEqual(paletteById('safe').light.slice(0, 3));
    expect(safe.colourOfSource('s1')).toBe(paletteById('safe').light[1]);
  });
});
