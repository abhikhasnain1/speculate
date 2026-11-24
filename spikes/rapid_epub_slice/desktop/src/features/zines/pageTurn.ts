// The state of the page-turn controller, pure: which spread is on the desk, which turn is playing, and which are waiting.
// The canvas feeds it the spread the document asks for and plays whatever it says is `active`.
import { spreadFor } from './spread';

/** How long one turn takes (ms). Queued turns run faster, so a quick run of clicks does not take seconds. */
export const TURN_MS = 700;
export const MIN_TURN_MS = 280;
/** Turns waiting behind the one playing; asking for more replaces the last one. */
export const MAX_QUEUE = 3;

export interface ActiveTurn {
  id: number;
  /** Leading page index of the spread turned away from, and the one turned to. */
  from: number;
  to: number;
  dir: 'next' | 'prev';
}
export interface TurnState {
  /** Leading page index of the spread that is on the desk (the one the turn started from, or the one shown at rest). */
  shown: number;
  active: ActiveTurn | null;
  queue: number[];
  nextId: number;
}

export const leadOf = (index: number, count: number): number => spreadFor(index, count)[0] ?? 0;

export function initialTurn(index = 0, count = 1): TurnState {
  return { shown: leadOf(index, count), active: null, queue: [], nextId: 1 };
}

/** The spread the user will end up on once everything queued has played. */
export function planned(s: TurnState): number {
  return s.queue.length ? s.queue[s.queue.length - 1]! : (s.active?.to ?? s.shown);
}

function start(s: TurnState, to: number): TurnState {
  if (to === s.shown) return { ...s, active: null };
  return {
    ...s,
    active: { id: s.nextId, from: s.shown, to, dir: to > s.shown ? 'next' : 'prev' },
    nextId: s.nextId + 1,
  };
}

/**
 * The document now asks for the spread led by `lead`. With nothing playing a turn starts. While one plays the request
 * waits its turn (at most MAX_QUEUE of them; further ones replace the last), and asking again for where it already ends
 * up changes nothing.
 */
export function requestSpread(s: TurnState, lead: number): TurnState {
  if (lead === planned(s)) return s;
  if (!s.active) return start({ ...s, queue: [] }, lead);
  // Going back to where the playing turn started: the queue is moot, finish this one and come back.
  const queue = s.queue.length >= MAX_QUEUE ? [...s.queue.slice(0, -1), lead] : [...s.queue, lead];
  return { ...s, queue };
}

/** The playing turn has landed: its target is now the spread on the desk, and the next queued turn (if any) starts. */
export function finishTurn(s: TurnState): TurnState {
  if (!s.active) return s;
  const landed: TurnState = { ...s, shown: s.active.to, active: null };
  // a queued turn to where we already are (went there and back) is skipped
  const queue = [...landed.queue];
  while (queue.length && queue[0] === landed.shown) queue.shift();
  const next = queue.shift();
  return next === undefined ? { ...landed, queue } : start({ ...landed, queue }, next);
}

/** Show `lead` at once, with no turn (reduce motion, a different zine, the page count changed). */
export function jumpTo(s: TurnState, lead: number): TurnState {
  return { ...s, shown: lead, active: null, queue: [] };
}

/** Turns waiting speed the one playing up: 700 ms alone, 350 with one waiting, 280 at the floor. */
export function turnDuration(s: TurnState): number {
  return Math.max(MIN_TURN_MS, Math.round(TURN_MS / (1 + s.queue.length)));
}

/** The page index the next/previous arrow goes to from `index`: the first page of the neighbouring spread. */
export function neighbour(index: number, count: number, dir: 'next' | 'prev'): number | null {
  const spread = spreadFor(index, count);
  if (dir === 'next') {
    const to = (spread[spread.length - 1] ?? 0) + 1;
    return to < count ? to : null;
  }
  const to = (spread[0] ?? 0) - 1;
  return to >= 0 ? (spreadFor(to, count)[0] ?? 0) : null;
}

/** "Page 3" or "Pages 2–3 of 8" for the label beside the arrows. */
export function positionLabel(index: number, count: number): string {
  const s = spreadFor(index, count);
  const first = (s[0] ?? 0) + 1;
  const last = (s[s.length - 1] ?? 0) + 1;
  return first === last ? `Page ${first} of ${count}` : `Pages ${first}–${last} of ${count}`;
}
