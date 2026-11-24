import { describe, expect, it } from 'vitest';
import {
  NO_OPTIONS,
  anyOption,
  buildOptions,
  describeCost,
  describeRebuild,
  formatBytes,
  optionLabels,
  optionsSummary,
  rebuildWork,
  sameOptions,
} from '../../../src/features/embed/options';
import type { EstimateOut } from '../../../src/api/types';

const both = { hide_names: true, clustering: true };
const names = { hide_names: true, clustering: false };
const cluster = { hide_names: false, clustering: true };

describe('build options', () => {
  it('neither is the default, and an older engine that sends nothing means neither', () => {
    expect(NO_OPTIONS).toEqual({ hide_names: false, clustering: false });
    expect(buildOptions({})).toEqual(NO_OPTIONS);
    expect(buildOptions(undefined)).toEqual(NO_OPTIONS);
    expect(buildOptions({ options: names })).toEqual(names);
    expect(anyOption(NO_OPTIONS)).toBe(false);
    expect(anyOption(cluster)).toBe(true);
    expect(sameOptions(both, { ...both })).toBe(true);
    expect(sameOptions(both, names)).toBe(false);
  });

  it('names them for badges and details', () => {
    expect(optionLabels(NO_OPTIONS)).toEqual([]);
    expect(optionLabels(both)).toEqual(['Names hidden', 'Clustering vectors']);
    expect(optionsSummary(NO_OPTIONS)).toBe('Standard');
    expect(optionsSummary(names)).toBe('Names hidden');
    expect(optionsSummary(both)).toBe('Names hidden · Clustering vectors');
  });

  it('formats disk sizes', () => {
    expect(formatBytes(512)).toBe('512 bytes');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatBytes(300 * 1024 * 1024)).toBe('300 MB');
    expect(formatBytes(3.5 * 1024 ** 3)).toBe('3.5 GB');
  });

  it('shows the cost honestly: the second set doubles the time and the disk', () => {
    const e: EstimateOut = {
      sources: [],
      words: 1000,
      passages: 40,
      skipped: 0,
      exact: true,
      embedding_passes: 2,
      vector_bytes: 40 * 768 * 4 * 2,
    };
    expect(describeCost(e, NO_OPTIONS)).toBeNull();
    expect(describeCost(e, cluster)).toMatch(/about twice as long/);
    expect(describeCost(e, cluster)).toMatch(/vectors will take about 240 KB/);
    expect(describeCost(undefined, cluster)).not.toMatch(/vectors will take/);
    expect(describeCost(e, names)).toMatch(/Names are found first/);
    expect(describeCost(e, names)).not.toMatch(/twice/);
  });

  it('a rebuild embeds only what the change needs', () => {
    expect(rebuildWork(NO_OPTIONS, cluster)).toEqual({ search: false, clustering: true });
    expect(rebuildWork(NO_OPTIONS, names)).toEqual({ search: true, clustering: false });
    expect(rebuildWork(NO_OPTIONS, both)).toEqual({ search: true, clustering: true });
    expect(rebuildWork(cluster, both)).toEqual({ search: true, clustering: true });
    expect(rebuildWork(both, cluster)).toEqual({ search: true, clustering: true });
    expect(rebuildWork(cluster, NO_OPTIONS)).toEqual({ search: false, clustering: false });
  });

  it('says what a rebuild does, and that groups and passages stay', () => {
    const db = { chunk_count: 100, dimension: 768 };
    const add = describeRebuild(db, NO_OPTIONS, cluster);
    expect(add.passes).toBe(1);
    expect(add.vectorBytes).toBe(100 * 768 * 4 * 2);
    expect(add.sentences.join(' ')).toMatch(/search vectors are kept/);
    expect(add.sentences.join(' ')).toMatch(/saved groups stay exactly as they are/);
    const all = describeRebuild(db, NO_OPTIONS, both);
    expect(all.passes).toBe(2);
    expect(all.sentences.join(' ')).toMatch(/embedded again, twice/);
    const drop = describeRebuild(db, cluster, NO_OPTIONS);
    expect(drop.passes).toBe(0);
    expect(drop.vectorBytes).toBe(100 * 768 * 4);
    expect(drop.sentences.join(' ')).toMatch(/Nothing is embedded again/);
    expect(describeRebuild(db, names, names).sentences[0]).toMatch(/Nothing to change/);
  });
});
