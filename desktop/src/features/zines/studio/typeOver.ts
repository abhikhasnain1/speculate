// Typing over a selection, the way a word processor does it: the new text keeps the look of the text it replaces (font,
// size, colour, bold and the rest), and replacing everything (Ctrl+A) keeps the first paragraph's alignment too.
// ProseMirror takes the marks at the start of the range, which for a select-all is the document itself: no marks at all.
import { Extension } from '@tiptap/core';
import type { Mark } from '@tiptap/pm/model';
import { Plugin, TextSelection } from '@tiptap/pm/state';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

/** The transaction that types `text` over the selection (or `from`..`to`), or null when the default is already right. */
export function typeOverTransaction(
  state: EditorState,
  text: string,
  from = state.selection.from,
  to = state.selection.to,
): Transaction | null {
  if (from === to || state.storedMarks) return null; // a caret, or marks the toolbar chose on purpose
  const { doc } = state;
  let marks: readonly Mark[] | null = null;
  doc.nodesBetween(from, to, (node) => {
    if (marks) return false;
    if (node.isText) {
      marks = node.marks;
      return false;
    }
    return true;
  });
  if (!marks) return null;
  // stay inside the first and last paragraph of the range, so a replaced whole text is one paragraph that keeps its own
  // attributes (alignment) instead of a new default one
  const start = TextSelection.near(doc.resolve(from), 1).from;
  const end = TextSelection.near(doc.resolve(to), -1).to;
  if (start > end) return null;
  const tr = state.tr;
  tr.setStoredMarks(marks);
  tr.insertText(text, start, end);
  // the caret goes after the new text (ProseMirror only does that when the selection ended where the text did)
  tr.setSelection(TextSelection.create(tr.doc, start + text.length));
  return tr;
}

/** Type `text` over the current selection of a view, keeping the replaced text's look. False when the default is fine. */
export function typeOver(view: EditorView, text: string): boolean {
  const tr = typeOverTransaction(view.state, text);
  if (!tr) return false;
  view.dispatch(tr.scrollIntoView());
  return true;
}

export const KeepLookWhenTyping = Extension.create({
  name: 'keepLookWhenTyping',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          handleTextInput: (view, from, to, text) => {
            const tr = typeOverTransaction(view.state, text, from, to);
            if (!tr) return false;
            view.dispatch(tr.scrollIntoView());
            return true;
          },
        },
      }),
    ];
  },
});
