// Three coach marks on first open, then never again (remembered per browser profile).
import { useEffect, useState } from 'react';
import { Button } from '../../../ui';

const KEY = 'speculate.zines.coach.v1';
const MARKS = [
  {
    title: 'Draw frames with the tools',
    body: 'Pick Text, Picture or Shape on the left, then drag on the page. Press V to go back to selecting.',
    where: 'left',
  },
  {
    title: 'Everything snaps',
    body: 'Frames snap to edges, centres and each other, and you see the distance. Hold Ctrl to move freely.',
    where: 'centre',
  },
  {
    title: 'Right-click for more',
    body: 'Duplicate, crop, copy style and more are in the right-click menu. Press ? for every shortcut.',
    where: 'right',
  },
] as const;

function seen(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function CoachMarks() {
  const [i, setI] = useState(() => (seen() ? -1 : 0));
  useEffect(() => {
    if (i === -1) {
      try {
        localStorage.setItem(KEY, '1');
      } catch {
        /* storage may be unavailable */
      }
    }
  }, [i]);
  // On a very short window the tips would cover the canvas and the zoom controls: wait (they stay unseen).
  if (i < 0 || i >= MARKS.length || window.innerHeight < 640) return null;
  const m = MARKS[i]!;
  return (
    <div
      className={`studio-coach studio-coach--${m.where} studio-float`}
      role="dialog"
      aria-label="Tip"
      data-testid="coach-mark"
      data-no-select=""
    >
      <p className="studio-coach__n">
        Tip {i + 1} of {MARKS.length}
      </p>
      <h2>{m.title}</h2>
      <p>{m.body}</p>
      <div className="studio-row">
        <Button size="sm" variant="ghost" onClick={() => setI(-1)}>
          Skip
        </Button>
        <Button size="sm" variant="accent" onClick={() => setI(i + 1 >= MARKS.length ? -1 : i + 1)}>
          {i + 1 >= MARKS.length ? 'Got it' : 'Next'}
        </Button>
      </div>
    </div>
  );
}

export function resetCoachMarks(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
