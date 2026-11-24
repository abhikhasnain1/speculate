import { describe, expect, it } from 'vitest';
import { scaleTicks, tickWords } from '../../../src/features/observe/lib/chart2d';
import {
  AXIS_HIDDEN_HELP,
  GIZMO_HELP,
  HOME,
  HOME_CAM,
  gizmoLines,
} from '../../../src/features/observe/lib/axis3d';
import {
  axisValueTitle,
  displayQuery,
  weakMatchNotice,
  friendlyQuery,
  scoreFor,
  scoreLabel,
  towardPole,
} from '../../../src/features/observe/lib/format';
import { axisSpec } from '../../../src/features/observe/lib/query';

const poles = { negative: 'calm', positive: 'violent' };

describe('towardPole: plain words for an axis value', () => {
  it('the sign picks the idea and the size is a rounded percentage', () => {
    expect(towardPole(-0.946, poles)).toBe('95% toward calm');
    expect(towardPole(0.4, poles)).toBe('40% toward violent');
    expect(towardPole(0.004, poles)).toBe('midway');
    expect(towardPole(0, poles)).toBe('midway');
    expect(towardPole(-0.0, poles)).toBe('midway');
  });
  it('is capped at 100% and never says negative, positive or position', () => {
    expect(towardPole(1.7, poles)).toBe('100% toward violent');
    for (const v of [-0.9, 0.2, 0])
      expect(towardPole(v, poles)).not.toMatch(/negative|positive|position/i);
  });
  it('keeps the raw number for a tooltip', () => {
    expect(axisValueTitle(-0.946)).toBe('axis value \u22120.946');
    expect(axisValueTitle(0.25)).toBe('axis value 0.250');
  });
  it('labels a hit, and falls back to the plain score without an axis', () => {
    expect(scoreLabel({ score: 0, axis_value: -0.95 }, poles)).toBe('95% toward calm');
    expect(scoreLabel({ score: 0.4 }, null)).toBe('0.4000');
    const spec = axisSpec('calm', 'violent');
    expect(scoreFor({ score: 0, axis_value: 0.4 }, spec)).toBe('40% toward violent');
  });
});

describe('the about field in displayed query text', () => {
  it('shows about "sea" instead of (near "sea")', () => {
    expect(friendlyQuery('calm \u2194 violent (near "sea")')).toBe(
      'calm \u2194 violent, about "sea"',
    );
    expect(displayQuery(axisSpec('calm', 'violent', 'sea'))).toBe(
      'calm \u2194 violent, about "sea"',
    );
    expect(displayQuery(axisSpec('calm', 'violent'))).toBe('calm \u2194 violent');
  });
});

describe('axis scale ticks use the two ideas', () => {
  it('says "% idea" and "midway", with the raw value as the tooltip', () => {
    const t = scaleTicks(-0.9, 0.5, false, poles);
    expect(t.map((x) => x.label)).toEqual(['50% violent', '20% calm', '90% calm']);
    expect(t[2]!.title).toBe('axis value \u22120.900');
    expect(tickWords(0, poles)).toBe('midway');
  });
  it('a flipped chart still reads the real values', () => {
    const t = scaleTicks(-0.5, 0.9, true, poles);
    expect(t.map((x) => x.label)).toEqual(['90% calm', '20% calm', '50% violent']);
  });
});

describe('the 3D starting view shows all three main directions', () => {
  it('opens at a slight angle, about 30 degrees by 20', () => {
    expect(Math.abs(HOME.yaw)).toBeGreaterThan(0.4);
    expect(Math.abs(HOME.pitch)).toBeGreaterThan(0.25);
  });
  it('every line of the corner marker is clearly visible at the start', () => {
    const lines = gizmoLines(HOME_CAM.q, 30);
    expect(lines.map((l) => l.label)).toEqual(['1', '2', '3']);
    for (const l of lines) expect(l.length).toBeGreaterThan(10);
  });
  it('the marker explains itself', () => {
    expect(GIZMO_HELP).toMatch(
      /Broad spread: the main directions of difference between passages, 1 being the largest/,
    );
    expect(AXIS_HIDDEN_HELP).toMatch(/no arrow is drawn/);
  });
});

describe('the weak-matches notice', () => {
  it('asks for a broader word only when a search by words scored low', () => {
    expect(weakMatchNotice('text', 0.2)).toMatch(/Weak matches: the best score is only 0\.20/);
    expect(weakMatchNotice('both', 0.2)).toMatch(/Weak matches/);
    expect(weakMatchNotice('text', 0.6)).toBe('');
  });
  it('stays quiet for searches whose scores are never similarities to a phrase', () => {
    // Distinctive passages, Outliers and Bridges rank by difference, so 0.2 is a good score and "a broader word" is no advice.
    for (const kind of ['axis', 'contrast', 'surprise', 'bridge'] as const)
      expect(weakMatchNotice(kind, 0.1)).toBe('');
  });
});
