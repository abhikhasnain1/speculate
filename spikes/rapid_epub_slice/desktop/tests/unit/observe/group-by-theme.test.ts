import { describe, expect, it } from 'vitest';
import {
  THEME_HELP,
  THEME_ONE_SOURCE,
  themeDisabledReason,
} from '../../../src/features/observe/components/ThemeSwitch';
import { keywordSelection } from '../../../src/features/observe/lib/words';
import { withGrouping } from '../../../src/features/observe/lib/regions';
import {
  DEFAULT_EXPLORER,
  OBSERVE_VIEWS,
  sanitiseExplorer,
} from '../../../src/features/observe/lib/session';
import type { QuerySpec } from '../../../src/api/types';

describe('Group by theme: when it can be used', () => {
  it('needs two sources, and says why not with one', () => {
    expect(themeDisabledReason(1)).toBe(THEME_ONE_SOURCE);
    expect(themeDisabledReason(0)).toBe(THEME_ONE_SOURCE);
    expect(themeDisabledReason(2)).toBe('');
    expect(THEME_ONE_SOURCE).toMatch(/at least two sources/);
  });

  it('says what it changes and what it leaves alone', () => {
    expect(THEME_HELP).toMatch(/Group by theme/);
    expect(THEME_HELP).toMatch(/Searches still rank by the real meaning/);
  });
});

describe('queries name the arrangement their regions belong to', () => {
  const region: QuerySpec = { kind: 'region', level: 'fine', region: 4 };
  const bridge: QuerySpec = { kind: 'bridge', level: 'fine', between: [1, 2] };
  it('adds the theme arrangement to region and bridge queries, and only then', () => {
    expect(withGrouping(region, 'theme')).toEqual({ ...region, grouping: 'theme' });
    expect(withGrouping(bridge, 'theme')).toEqual({ ...bridge, grouping: 'theme' });
    expect(withGrouping(region, 'source')).toEqual(region);
    expect('grouping' in withGrouping({ ...region, grouping: 'theme' }, 'source')).toBe(false);
  });
  it('leaves every other kind of query as it is', () => {
    const text: QuerySpec = { kind: 'text', text: 'rain' };
    const axis: QuerySpec = { kind: 'axis', negative: 'calm', positive: 'violent' };
    expect(withGrouping(text, 'theme')).toBe(text);
    expect(withGrouping(axis, 'theme')).toBe(axis);
    expect(withGrouping(null, 'theme')).toBeNull();
  });
  it('the words of a selected region are asked of the same arrangement', () => {
    const base = {
      spec: region,
      region: { id: 4, level: 'fine' as const },
      only: undefined,
      must: null,
    };
    expect(keywordSelection(base)).toEqual({ region: { level: 'fine', region: 4 } });
    expect(keywordSelection({ ...base, grouping: 'theme' })).toEqual({
      region: { level: 'fine', region: 4, grouping: 'theme' },
    });
  });
});

describe('what Observe keeps per database', () => {
  it('keeps the arrangement, and the axis view is a view that can be restored', () => {
    expect(DEFAULT_EXPLORER.grouping).toBe('source');
    expect(sanitiseExplorer({ grouping: 'theme' })!.grouping).toBe('theme');
    expect(sanitiseExplorer({ grouping: 'sideways' })!.grouping).toBe('source');
    expect(sanitiseExplorer({})!.grouping).toBe('source');
    expect(OBSERVE_VIEWS).toContain('axis');
    expect(sanitiseExplorer({ view: 'axis' })!.view).toBe('axis');
    expect(sanitiseExplorer({ view: 'cube' })!.view).toBe('3d');
  });
});
