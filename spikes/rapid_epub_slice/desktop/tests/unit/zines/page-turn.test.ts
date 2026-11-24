import { describe, expect, it } from 'vitest';
import {
  MAX_QUEUE,
  MIN_TURN_MS,
  TURN_MS,
  finishTurn,
  initialTurn,
  jumpTo,
  neighbour,
  planned,
  positionLabel,
  requestSpread,
  turnDuration,
} from '../../../src/features/zines/pageTurn';

describe('the page turn controller', () => {
  it('starts a turn forwards and backwards, and lands on the new spread', () => {
    let s = initialTurn(0, 8);
    s = requestSpread(s, 1);
    expect(s.active).toMatchObject({ from: 0, to: 1, dir: 'next' });
    s = finishTurn(s);
    expect(s).toMatchObject({ shown: 1, active: null, queue: [] });
    s = requestSpread(s, 0);
    expect(s.active).toMatchObject({ from: 1, to: 0, dir: 'prev' });
    expect(finishTurn(s).shown).toBe(0);
  });

  it('queues rapid clicks and plays them in order, one at a time', () => {
    let s = requestSpread(initialTurn(0, 10), 1);
    s = requestSpread(s, 3);
    s = requestSpread(s, 5);
    expect(s.active?.to).toBe(1);
    expect(s.queue).toEqual([3, 5]);
    expect(planned(s)).toBe(5);
    s = finishTurn(s);
    expect(s.active).toMatchObject({ from: 1, to: 3 });
    s = finishTurn(s);
    expect(s.active).toMatchObject({ from: 3, to: 5 });
    s = finishTurn(s);
    expect(s).toMatchObject({ shown: 5, active: null, queue: [] });
  });

  it('asking again for where it already ends up changes nothing', () => {
    let s = requestSpread(initialTurn(0, 10), 3);
    const before = s;
    s = requestSpread(s, 3);
    expect(s).toBe(before);
  });

  it('keeps at most MAX_QUEUE turns waiting; more replace the last', () => {
    let s = requestSpread(initialTurn(0, 20), 1);
    for (const to of [3, 5, 7, 9, 11]) s = requestSpread(s, to);
    expect(s.queue).toHaveLength(MAX_QUEUE);
    expect(planned(s)).toBe(11);
  });

  it('skips a queued turn to the spread it is already on (forward then straight back)', () => {
    let s = requestSpread(initialTurn(3, 10), 5);
    s = requestSpread(s, 3); // changed their mind while the turn to 5 plays
    s = finishTurn(s);
    expect(s.shown).toBe(5);
    expect(s.active).toMatchObject({ from: 5, to: 3, dir: 'prev' });
  });

  it('speeds turns up when others wait, never below the floor', () => {
    let s = requestSpread(initialTurn(0, 20), 1);
    expect(turnDuration(s)).toBe(TURN_MS);
    s = requestSpread(s, 3);
    expect(turnDuration(s)).toBe(TURN_MS / 2);
    s = requestSpread(requestSpread(s, 5), 7);
    expect(turnDuration(s)).toBeGreaterThanOrEqual(MIN_TURN_MS);
  });

  it('jumps without a turn (reduce motion) and drops anything waiting', () => {
    let s = requestSpread(requestSpread(initialTurn(0, 10), 1), 3);
    s = jumpTo(s, 3);
    expect(s).toMatchObject({ shown: 3, active: null, queue: [] });
  });

  it('finding the neighbouring spread: the cover is alone, then pairs, an odd last page is alone', () => {
    expect(neighbour(0, 8, 'prev')).toBeNull();
    expect(neighbour(0, 8, 'next')).toBe(1);
    expect(neighbour(1, 8, 'next')).toBe(3);
    expect(neighbour(2, 8, 'next')).toBe(3);
    expect(neighbour(3, 8, 'prev')).toBe(1);
    expect(neighbour(1, 8, 'prev')).toBe(0);
    expect(neighbour(7, 8, 'next')).toBeNull();
    expect(neighbour(6, 8, 'next')).toBe(7);
  });

  it('names the position', () => {
    expect(positionLabel(0, 8)).toBe('Page 1 of 8');
    expect(positionLabel(2, 8)).toBe('Pages 2–3 of 8');
    expect(positionLabel(7, 8)).toBe('Page 8 of 8');
  });
});
