// Typing over a selection keeps the look of the replaced text (a word processor does; ProseMirror's select-all does not).
import '../ui/dom';
import { Editor } from '@tiptap/core';
import { AllSelection } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import { createZineExtensions } from '../../../src/features/zines/studio/fontSize';
import { typeOver } from '../../../src/features/zines/studio/typeOver';

const doc = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      attrs: { textAlign: 'center' },
      content: [
        {
          type: 'text',
          text: 'Hello brave',
          marks: [{ type: 'bold' }, { type: 'textStyle', attrs: { color: '#aa2200' } }],
        },
        { type: 'text', text: ' world' },
      ],
    },
  ],
};
function make() {
  return new Editor({ extensions: createZineExtensions(), content: doc as never });
}

describe('typing over a selection', () => {
  it('after select all, the new text keeps the first run look and the paragraph alignment', () => {
    const ed = make();
    ed.view.dispatch(ed.state.tr.setSelection(new AllSelection(ed.state.doc)));
    expect(typeOver(ed.view, 'Q')).toBe(true);
    // with a caret the default already carries the marks along
    for (const ch of 'uiet') expect(typeOver(ed.view, ch)).toBe(false);
    ed.view.dispatch(ed.state.tr.insertText('uiet'));
    const json = ed.getJSON() as {
      content: {
        attrs?: { textAlign?: string };
        content: { text: string; marks?: { type: string }[] }[];
      }[];
    };
    expect(json.content).toHaveLength(1);
    expect(json.content[0]!.attrs?.textAlign).toBe('center');
    expect(json.content[0]!.content.map((n) => n.text).join('')).toBe('Quiet');
    expect(json.content[0]!.content[0]!.marks?.map((m) => m.type)).toEqual(
      expect.arrayContaining(['bold', 'textStyle']),
    );
    ed.destroy();
  });
});
