import { describe, expect, it } from 'vitest';
import { boxMode, boxTransition } from '../../../src/features/zines/textBox';
import type { BoxEvent, BoxState } from '../../../src/features/zines/textBox';

const run = (start: BoxState, ...events: BoxEvent[]) => events.reduce(boxTransition, start);
const none: BoxState = { mode: 'none', exists: true };

describe('text box states', () => {
  it('a drawn box is selected, not editing', () => {
    expect(run(none, 'draw')).toEqual({ mode: 'selected', exists: true });
  });
  it('one click selects, a double click edits', () => {
    expect(run(none, 'click').mode).toBe('selected');
    expect(run(none, 'click', 'dblclick').mode).toBe('editing');
    expect(run(none, 'click', 'enter').mode).toBe('editing');
  });
  it('a click inside the box being edited leaves it editing', () => {
    expect(run(none, 'draw', 'dblclick', 'click').mode).toBe('editing');
  });
  it('Escape leaves editing for selected, then deselects', () => {
    expect(run(none, 'draw', 'dblclick', 'escape').mode).toBe('selected');
    expect(run(none, 'draw', 'dblclick', 'escape', 'escape').mode).toBe('none');
  });
  it('clicking away deselects and never removes the box, empty or not', () => {
    for (const before of [['draw'], ['draw', 'dblclick']] as BoxEvent[][]) {
      const s = run(none, ...before, 'clickAway');
      expect(s).toEqual({ mode: 'none', exists: true });
    }
  });
  it('only Delete on a selected box removes it, and Delete while typing does not', () => {
    expect(run(none, 'draw', 'delete').exists).toBe(false);
    expect(run(none, 'draw', 'dblclick', 'delete').exists).toBe(true);
    expect(run(none, 'delete').exists).toBe(true); // nothing selected: nothing to delete
  });
  it('a removed box stays removed', () => {
    expect(run(none, 'draw', 'delete', 'draw', 'dblclick').exists).toBe(false);
  });
  it('reads the mode off the studio state', () => {
    expect(boxMode('a', [], null)).toBe('none');
    expect(boxMode('a', ['a'], null)).toBe('selected');
    expect(boxMode('a', ['a'], 'a')).toBe('editing');
    expect(boxMode('a', ['b'], 'a')).toBe('none');
  });
});
