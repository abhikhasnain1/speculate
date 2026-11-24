// Wave 4, package D (item 9): a source detail named like a built-in Colour by choice stays distinct.
import { describe, expect, it } from 'vitest';
import { detailColourLabel } from '../../../src/features/observe/lib/colourBy';

const BUILT = ['Colour: rank', 'Colour: source', 'Colour: map region'];

describe('Colour by labels', () => {
  it('leaves a detail with its own name alone', () => {
    expect(detailColourLabel('decade', BUILT)).toBe('Colour: decade');
  });
  it('labels a detail called "source" as a detail, so the menu never lists "source" twice', () => {
    expect(detailColourLabel('source', BUILT)).toBe('Colour: source (detail)');
    expect(detailColourLabel('Source', BUILT)).toBe('Colour: Source (detail)');
  });
  it('keeps going when the detail label is taken too', () => {
    const taken = [...BUILT, 'Colour: source (detail)'];
    expect(detailColourLabel('source', taken)).toBe('Colour: source (detail 2)');
  });
});
