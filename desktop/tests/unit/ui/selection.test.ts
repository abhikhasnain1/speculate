import { describe, expect, it } from 'vitest';
import {
  EMPTY_SELECTION,
  clearSelection,
  pick,
  prune,
  selectAll,
} from '../../../src/ui/library/selection';

const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
const sel = (s: ReturnType<typeof pick>) => [...s.selected].sort();

describe('selection model', () => {
  it('single click selects one and sets the anchor', () => {
    const s = pick(EMPTY_SELECTION, ids, 'c');
    expect(sel(s)).toEqual(['c']);
    expect(s.anchor).toBe('c');
    expect(pick(s, ids, 'e').selected.has('c')).toBe(false);
  });
  it('toggle adds and removes without clearing', () => {
    let s = pick(EMPTY_SELECTION, ids, 'a');
    s = pick(s, ids, 'c', { toggle: true });
    expect(sel(s)).toEqual(['a', 'c']);
    s = pick(s, ids, 'a', { toggle: true });
    expect(sel(s)).toEqual(['c']);
  });
  it('shift selects a range from the anchor in either direction', () => {
    let s = pick(EMPTY_SELECTION, ids, 'b');
    s = pick(s, ids, 'e', { shift: true });
    expect(sel(s)).toEqual(['b', 'c', 'd', 'e']);
    s = pick(s, ids, 'a', { shift: true });
    expect(sel(s)).toEqual(['a', 'b']);
    expect(s.anchor).toBe('b');
  });
  it('ctrl+shift extends the existing selection', () => {
    let s = pick(EMPTY_SELECTION, ids, 'a');
    s = pick(s, ids, 'c', { toggle: true });
    s = pick(s, ids, 'e', { shift: true, toggle: true });
    expect(sel(s)).toEqual(['a', 'c', 'd', 'e']);
  });
  it('select all and clear', () => {
    const all = selectAll(EMPTY_SELECTION, ids);
    expect(all.selected.size).toBe(6);
    expect(clearSelection(all).selected.size).toBe(0);
  });
  it('prunes ids that disappear', () => {
    const s = selectAll(EMPTY_SELECTION, ids);
    const p = prune(s, ['a', 'b']);
    expect(sel(p)).toEqual(['a', 'b']);
    expect(prune(p, ['a', 'b'])).toBe(p);
  });
});
