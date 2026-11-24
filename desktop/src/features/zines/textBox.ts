// A text box has three states, as in any layout tool: not selected, selected (outline and handles, a click away from
// editing) and editing (a caret inside, the outline still drawn). These are the only ways between them.
//
//   draw         the box is selected, not edited: you drew it, now you can move it or double-click to type
//   click        selects (and leaves an edit in progress alone)
//   dblclick     edits; Enter on a selected box does the same
//   escape       editing -> selected; selected -> nothing selected
//   clickAway    nothing selected. The box itself stays, empty or not: only Delete removes it
//   delete       a selected box (not one being edited: there Delete is a key in the text) is removed
export type BoxMode = 'none' | 'selected' | 'editing';
export type BoxEvent = 'draw' | 'click' | 'dblclick' | 'enter' | 'escape' | 'clickAway' | 'delete';
export interface BoxState {
  mode: BoxMode;
  /** The frame is still on the page. */
  exists: boolean;
}

export function boxTransition(s: BoxState, event: BoxEvent): BoxState {
  if (!s.exists) return s;
  switch (event) {
    case 'draw':
      return { mode: 'selected', exists: true };
    case 'click':
      return { mode: s.mode === 'editing' ? 'editing' : 'selected', exists: true };
    case 'dblclick':
    case 'enter':
      return { mode: 'editing', exists: true };
    case 'escape':
      return { mode: s.mode === 'editing' ? 'selected' : 'none', exists: true };
    case 'clickAway':
      return { mode: 'none', exists: true };
    case 'delete':
      return s.mode === 'selected' ? { mode: 'none', exists: false } : s;
  }
}

/** The mode a frame is in, from what the studio holds. */
export function boxMode(
  frameId: string,
  selection: readonly string[],
  editingId: string | null,
): BoxMode {
  if (editingId === frameId && selection.includes(frameId)) return 'editing';
  return selection.includes(frameId) ? 'selected' : 'none';
}
