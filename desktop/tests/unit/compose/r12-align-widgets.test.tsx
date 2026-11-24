import '../ui/dom';
import { act, render } from '@testing-library/react';
import { createRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ComposeEditor } from '../../../src/features/compose/editor/ComposeEditor';
import type { ComposeEditorHandle } from '../../../src/features/compose/editor/ComposeEditor';
import { docAlign } from '../../../src/features/compose/editor/doc';
import { widgetSignature } from '../../../src/features/compose/editor/extensions';
import { markParts } from '../../../src/features/compose/effects/parts';
import { resolveEffects } from '../../../src/features/compose/effects/presets';
import { LIGHT_CONTEXT } from '../../../src/features/compose/effects/types';
import type { EngineBlock } from '../../../src/features/compose/api';

const noop = () => undefined;
const settle = (ms = 400) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

function mount(effectStyle: 'underline' | 'strike_ghost' = 'underline') {
  const handle = createRef<ComposeEditorHandle>();
  const formats = vi.fn(async () => true);
  let setBlock: (b: EngineBlock) => void = noop;
  let setEffect: (style: string, colour?: string) => void = noop;
  const marks = [{ start: 6, end: 11, original: 'earth', current: 'world', index: 0 }];
  function Harness() {
    const [block, setB] = useState<EngineBlock>({});
    const [eff, setE] = useState(resolveEffects(undefined, effectStyle, 'hover_all').marks);
    setBlock = setB;
    setEffect = (_s, colour) => setE((e) => ({ ...e, color: colour ?? e.color }));
    return (
      <ComposeEditor
        ref={handle}
        docKey="v1|0"
        pageBase={0}
        pageText="hello world"
        runs={[]}
        block={block}
        marks={marks as never}
        effect={eff}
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
        onEditText={async () => true}
        onFormat={formats}
        onSelection={noop}
        onEditorReady={noop}
      />
    );
  }
  const view = render(<Harness />);
  return {
    handle,
    formats,
    view,
    setBlock: (b: EngineBlock) => act(() => setBlock(b)),
    setEffect: (colour: string) => act(() => setEffect('', colour)),
  };
}

describe('D1 alignment from outside the sheet', () => {
  it('applies a block alignment change to the document and never writes the old one back', async () => {
    const m = mount();
    await settle(50);
    const ed = () => m.handle.current!.editor!;
    expect(docAlign(ed().state.doc)).toBe('left');
    await m.setBlock({ align: 'center' });
    await settle(50);
    expect(docAlign(ed().state.doc)).toBe('center');
    expect(ed().view.dom.querySelector('p')?.getAttribute('style') ?? '').toContain('center');
    // A flush after the change must not send the stale left alignment back.
    await act(async () => void (await m.handle.current!.flush()));
    expect(m.formats).not.toHaveBeenCalled();
    expect(docAlign(ed().state.doc)).toBe('center');
  });
});

describe('D2 widget keys', () => {
  it('change with any drawing variable', () => {
    const base = resolveEffects(undefined, 'strike_ghost', 'hover_all').marks;
    const mark = { start: 0, end: 5, original: 'earth', current: 'world', index: 0 };
    const a = markParts(mark, base, LIGHT_CONTEXT);
    const b = markParts(mark, { ...base, color: '#00aa00' }, LIGHT_CONTEXT);
    expect(a.ghost).toBeDefined();
    expect(widgetSignature(a, base.style)).not.toBe(widgetSignature(b, base.style));
    expect(widgetSignature(a, base.style)).toBe(widgetSignature(a, base.style));
  });
});
