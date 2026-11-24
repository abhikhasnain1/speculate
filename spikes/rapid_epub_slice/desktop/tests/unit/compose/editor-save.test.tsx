import '../ui/dom';
import { act, render } from '@testing-library/react';
import { createRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ComposeEditor } from '../../../src/features/compose/editor/ComposeEditor';
import type { ComposeEditorHandle } from '../../../src/features/compose/editor/ComposeEditor';
import type { EngineRun } from '../../../src/features/compose/api';
import { serialise } from '../../../src/features/compose/editor/doc';
import { resolveEffects } from '../../../src/features/compose/effects/presets';
import { LIGHT_CONTEXT } from '../../../src/features/compose/effects/types';

interface Edit {
  char_start: number;
  char_end: number;
  replacement: string;
}
interface Call {
  edit: Edit;
  answer: (ok?: boolean, engineText?: string) => Promise<void>;
}

const EFFECT = resolveEffects(undefined, 'underline', 'hover_all').marks;
const noop = () => undefined;

/**
 * The editor wired the way ComposeScreen wires it, against a hand-driven engine: every onEditText call waits until the
 * test answers it, which is when the engine text (the props) changes.
 */
function mount(initial = 'hello world', runs: EngineRun[] = []) {
  const handle = createRef<ComposeEditorHandle>();
  const calls: Call[] = [];
  const formats = vi.fn(async () => true);
  let setKey: (k: string, text?: string) => void = noop;
  let setEngine: (t: string) => void = noop;
  let engine = initial;

  function Harness() {
    const [text, setText] = useState(initial);
    const [key, setDocKey] = useState('v1|0');
    setEngine = (t) => {
      engine = t;
      setText(t);
    };
    setKey = (k, t) => {
      if (t !== undefined) engine = t;
      setDocKey(k);
      if (t !== undefined) setText(t);
    };
    return (
      <ComposeEditor
        ref={handle}
        docKey={key}
        pageBase={0}
        pageText={text}
        runs={runs}
        block={{}}
        marks={[]}
        effect={EFFECT}
        context={LIGHT_CONTEXT}
        tokens={[]}
        mode="edit"
        focusStart={null}
        hoverRange={null}
        pending={[]}
        label="Test"
        onCycle={noop}
        onFocusStart={noop}
        onHoverWord={noop}
        onContextWord={noop}
        onUndo={noop}
        onRedo={noop}
        onEditText={(edit) =>
          new Promise<boolean>((resolve) => {
            calls.push({
              edit,
              answer: async (ok = true, engineText) => {
                await act(async () => {
                  if (ok) {
                    setEngine(
                      engineText ??
                        engine.slice(0, edit.char_start) +
                          edit.replacement +
                          engine.slice(edit.char_end),
                    );
                  }
                  resolve(ok);
                });
              },
            });
          })
        }
        onFormat={formats}
        onSelection={noop}
        onEditorReady={noop}
      />
    );
  }
  const view = render(<Harness />);
  const ed = () => handle.current!.editor!;
  const docText = () => serialise(ed().state.doc);
  /** Types at the caret like the keyboard does. */
  const type = (s: string) =>
    act(() => {
      ed().commands.insertContent(s);
    });
  const caretAt = (pos: number) =>
    act(() => {
      ed().commands.setTextSelection(pos);
    });
  return {
    handle,
    calls,
    view,
    ed,
    docText,
    type,
    caretAt,
    setKey: (k: string, t?: string) => act(() => setKey(k, t)),
    engine: () => engine,
    formats,
  };
}

/** Lets pending microtasks and the editor's 60 ms settle run. */
const settle = (ms = 120) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

afterEach(() => vi.useRealTimers());

describe('ComposeEditor save', () => {
  it('keeps what is typed while an edit is being saved, and the caret where it was', async () => {
    const m = mount();
    await settle();
    m.caretAt(12);
    await m.type('A');
    let done = false;
    const p = m.handle.current!.flush().then(() => (done = true));
    await settle(0);
    expect(m.calls).toHaveLength(1);
    await m.type('B'); // typed while the first edit is in flight
    await m.calls[0]!.answer();
    await settle();
    // The document still holds both characters, the caret is after them, and the second one is sent next.
    expect(m.docText()).toBe('hello worldAB');
    expect(m.ed().state.selection.from).toBe(14);
    expect(m.calls).toHaveLength(2);
    expect(m.calls[1]!.edit).toMatchObject({ char_start: 12, char_end: 12, replacement: 'B' });
    expect(done).toBe(false);
    await m.calls[1]!.answer();
    await p;
    await settle();
    expect(m.docText()).toBe('hello worldAB');
    expect(m.engine()).toBe('hello worldAB');
    expect(m.ed().state.selection.from).toBe(14);
  });

  it('rebuilds from the engine when it rejected the edit, keeping the caret', async () => {
    const m = mount();
    await settle();
    m.caretAt(6);
    await m.type('X');
    const p = m.handle.current!.flush();
    await settle(0);
    await m.calls[0]!.answer(false);
    await p;
    await settle();
    expect(m.docText()).toBe('hello world');
    expect(m.ed().state.selection.from).toBeGreaterThan(1);
  });

  it('flush() resolves only once the queued pass has been answered too', async () => {
    const m = mount();
    await settle();
    m.caretAt(12);
    await m.type('A');
    const first = m.handle.current!.flush();
    await settle(0);
    await m.type('B');
    let secondDone = false;
    const second = m.handle.current!.flush().then(() => (secondDone = true));
    await m.calls[0]!.answer();
    await settle();
    expect(secondDone).toBe(false);
    expect(m.calls).toHaveLength(2);
    await m.calls[1]!.answer();
    await Promise.all([first, second]);
    expect(secondDone).toBe(true);
    expect(m.engine()).toBe('hello worldAB');
  });

  it('stops quietly when the page changes under a save', async () => {
    const m = mount();
    await settle();
    m.caretAt(12);
    await m.type('A');
    const p = m.handle.current!.flush();
    await settle(0);
    await m.setKey('v1|1', 'a different page');
    await m.calls[0]!.answer(true, 'a different page');
    await p;
    await settle();
    expect(m.docText()).toBe('a different page');
    expect(m.calls).toHaveLength(1);
  });

  it('sends pending typing when the editor unmounts inside the debounce window', async () => {
    const m = mount();
    await settle();
    m.caretAt(12);
    await m.type('Z');
    expect(m.calls).toHaveLength(0);
    m.view.unmount();
    await settle(0);
    expect(m.calls).toHaveLength(1);
    expect(m.calls[0]!.edit).toMatchObject({ char_start: 11, replacement: 'Z' });
  });

  it('does not clear formatting that lives on other pages when it flushes', async () => {
    const m = mount('hello world', [{ start: 500, end: 520, bold: true }]);
    await settle();
    await m.handle.current!.flush();
    expect(m.formats).not.toHaveBeenCalled();
  });
});
