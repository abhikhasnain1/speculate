import './dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Editor } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import {
  FormatBar,
  RichTextEditor,
  createFormatExtensions,
  formatEditorProps,
  stepFontSize,
  useEditor,
} from '../../../src/ui';
import type { FormatBarProps } from '../../../src/ui';
import { expectNoA11yViolations } from './dom';

function Harness({
  content,
  onEditor,
  ...bar
}: { content: string; onEditor: (e: Editor) => void } & Partial<FormatBarProps>) {
  const editor = useEditor({
    extensions: createFormatExtensions(),
    content,
    immediatelyRender: true,
    editorProps: formatEditorProps(),
  });
  if (editor) onEditor(editor);
  return (
    <div>
      <FormatBar editor={editor} compact={false} {...bar} />
      <RichTextEditor editor={editor} />
    </div>
  );
}

function setup(content = '<p>Hello brave world</p>', props: Partial<FormatBarProps> = {}) {
  let editor!: Editor;
  const utils = render(<Harness content={content} onEditor={(e) => (editor = e)} {...props} />);
  return {
    ...utils,
    get editor() {
      return editor;
    },
  };
}
const selectAll = (e: Editor) => act(() => void e.commands.selectAll());
const key = (e: Editor, init: KeyboardEventInit & { keyCode: number }) =>
  act(() => void fireEvent.keyDown(e.view.dom, { bubbles: true, cancelable: true, ...init }));

describe('FormatBar', () => {
  it('is a labelled toolbar with named controls', () => {
    setup();
    expect(screen.getByRole('toolbar', { name: 'Text formatting' })).toBeTruthy();
    for (const name of [
      'Bold',
      'Italic',
      'Underline',
      'Strikethrough',
      'Text colour',
      'Highlight',
      'Align left',
      'Align centre',
      'Align right',
      'Justify',
      'Line spacing',
      'Letter spacing',
      'Letter case',
      'Clear formatting',
      'Smaller',
      'Larger',
    ]) {
      expect(screen.getByRole('button', { name }), name).toBeTruthy();
    }
    expect(screen.getByRole('combobox', { name: 'Text style' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Font' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Size in pixels' })).toBeTruthy();
  });

  it('toggles bold and reflects the selection state', async () => {
    const s = setup();
    selectAll(s.editor);
    const bold = screen.getByRole('button', { name: 'Bold' });
    expect(bold.getAttribute('aria-pressed')).toBe('false');
    await userEvent.click(bold);
    expect(s.editor.isActive('bold')).toBe(true);
    expect(screen.getByRole('button', { name: 'Bold' }).getAttribute('aria-pressed')).toBe('true');
    expect(s.editor.getHTML()).toContain('<strong>');
  });

  it('keyboard shortcuts: Ctrl+B, Ctrl+I, Ctrl+U, Ctrl+Shift+X', () => {
    const s = setup();
    selectAll(s.editor);
    key(s.editor, { key: 'b', code: 'KeyB', keyCode: 66, ctrlKey: true });
    expect(s.editor.isActive('bold')).toBe(true);
    key(s.editor, { key: 'i', code: 'KeyI', keyCode: 73, ctrlKey: true });
    expect(s.editor.isActive('italic')).toBe(true);
    key(s.editor, { key: 'u', code: 'KeyU', keyCode: 85, ctrlKey: true });
    expect(s.editor.isActive('underline')).toBe(true);
    key(s.editor, { key: 'X', code: 'KeyX', keyCode: 88, ctrlKey: true, shiftKey: true });
    expect(s.editor.isActive('strike')).toBe(true);
  });

  it('keyboard shortcuts: alignment and font size', () => {
    const s = setup();
    selectAll(s.editor);
    key(s.editor, { key: 'E', code: 'KeyE', keyCode: 69, ctrlKey: true, shiftKey: true });
    expect(s.editor.isActive({ textAlign: 'center' })).toBe(true);
    key(s.editor, { key: 'R', code: 'KeyR', keyCode: 82, ctrlKey: true, shiftKey: true });
    expect(s.editor.isActive({ textAlign: 'right' })).toBe(true);
    key(s.editor, { key: 'J', code: 'KeyJ', keyCode: 74, ctrlKey: true, shiftKey: true });
    expect(s.editor.isActive({ textAlign: 'justify' })).toBe(true);
    key(s.editor, { key: 'L', code: 'KeyL', keyCode: 76, ctrlKey: true, shiftKey: true });
    expect(s.editor.isActive({ textAlign: 'left' })).toBe(true);
    key(s.editor, { key: ']', code: 'BracketRight', keyCode: 221, ctrlKey: true });
    expect(s.editor.getAttributes('textStyle').fontSize).toBe('20px'); // 18 -> next step
    key(s.editor, { key: '[', code: 'BracketLeft', keyCode: 219, ctrlKey: true });
    expect(s.editor.getAttributes('textStyle').fontSize).toBe('18px');
  });

  it('size stepper steps through the scale and accepts typed sizes', async () => {
    const s = setup();
    selectAll(s.editor);
    await userEvent.click(screen.getByRole('button', { name: 'Larger' }));
    expect(s.editor.getAttributes('textStyle').fontSize).toBe('20px');
    const input = screen.getByRole('textbox', { name: 'Size in pixels' });
    await userEvent.clear(input);
    await userEvent.type(input, '30{Enter}');
    expect(s.editor.getAttributes('textStyle').fontSize).toBe('30px');
    expect(stepFontSize(30, -1)).toBe(28);
    expect(stepFontSize(72, 1)).toBe(72);
  });

  it('shows mixed values as an en dash', () => {
    const s = setup(
      '<p><span style="font-size: 14px">small</span> and <span style="font-size: 28px">large</span></p>',
    );
    selectAll(s.editor);
    const size = screen.getByRole('textbox', { name: 'Size in pixels' }) as HTMLInputElement;
    expect(size.value).toBe('–');
    const family = screen.getByRole('combobox', { name: 'Font' });
    expect(family.textContent).toContain('Newsreader');
  });

  it('applies style presets', async () => {
    const s = setup();
    await userEvent.click(screen.getByRole('combobox', { name: 'Text style' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Title' }));
    expect(s.editor.isActive('heading', { level: 1 })).toBe(true);
  });

  it('clears formatting', async () => {
    const s = setup('<h2><strong>Hello</strong></h2>');
    selectAll(s.editor);
    await userEvent.click(screen.getByRole('button', { name: 'Clear formatting' }));
    expect(s.editor.getHTML()).toBe('<p>Hello</p>');
  });

  it('shows list controls only when the host (zines) enables them', async () => {
    const a = setup();
    expect(screen.queryByRole('button', { name: 'Bulleted list' })).toBeNull();
    a.unmount();
    const b = setup('<p>One</p>', { features: { lists: true } });
    selectAll(b.editor);
    await userEvent.click(screen.getByRole('button', { name: 'Bulleted list' }));
    expect(b.editor.isActive('bulletList')).toBe(true);
  });

  it('collapses secondary controls into an overflow when compact', async () => {
    setup('<p>Hello</p>', { compact: true });
    expect(screen.queryByRole('button', { name: 'Align left' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'More formatting' }));
    expect(await screen.findByRole('button', { name: 'Align left' })).toBeTruthy();
  });

  it('sets text colour from the swatch picker', async () => {
    const s = setup();
    selectAll(s.editor);
    await userEvent.click(screen.getByRole('button', { name: 'Text colour' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Blue' }));
    expect(s.editor.getAttributes('textStyle').color).toBe('#0078bf');
  });

  it('has no axe violations', async () => {
    const { container } = setup();
    await act(async () => undefined);
    await expectNoA11yViolations(container);
  });
});
