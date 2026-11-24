import { Extension } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TextStyleKit } from '@tiptap/extension-text-style';
import TextAlign from '@tiptap/extension-text-align';
import Highlight from '@tiptap/extension-highlight';

export type TextCase = 'none' | 'uppercase' | 'lowercase' | 'capitalize';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    letterSpacing: {
      setLetterSpacing: (value: string) => ReturnType;
      unsetLetterSpacing: () => ReturnType;
    };
    textCase: {
      setTextCase: (value: TextCase) => ReturnType;
    };
  }
}

/** Letter spacing as a textStyle attribute (CSS `letter-spacing`, in em). */
export const LetterSpacing = Extension.create({
  name: 'letterSpacing',
  addGlobalAttributes() {
    return [
      {
        types: ['textStyle'],
        attributes: {
          letterSpacing: {
            default: null,
            parseHTML: (el) => el.style.letterSpacing || null,
            renderHTML: (attrs) =>
              attrs.letterSpacing ? { style: `letter-spacing: ${attrs.letterSpacing}` } : {},
          },
        },
      },
    ];
  },
  addCommands() {
    return {
      setLetterSpacing:
        (value) =>
        ({ chain }) =>
          chain().setMark('textStyle', { letterSpacing: value }).run(),
      unsetLetterSpacing:
        () =>
        ({ chain }) =>
          chain().setMark('textStyle', { letterSpacing: null }).removeEmptyTextStyle().run(),
    };
  },
});

/** Case as a textStyle attribute (CSS `text-transform`), so the stored text is untouched. */
export const TextTransform = Extension.create({
  name: 'textTransform',
  addGlobalAttributes() {
    return [
      {
        types: ['textStyle'],
        attributes: {
          textTransform: {
            default: null,
            parseHTML: (el) => el.style.textTransform || null,
            renderHTML: (attrs) =>
              attrs.textTransform ? { style: `text-transform: ${attrs.textTransform}` } : {},
          },
        },
      },
    ];
  },
  addCommands() {
    return {
      setTextCase:
        (value) =>
        ({ chain }) =>
          value === 'none'
            ? chain().setMark('textStyle', { textTransform: null }).removeEmptyTextStyle().run()
            : chain().setMark('textStyle', { textTransform: value }).run(),
    };
  },
});

/** Font sizes the stepper and Ctrl+] / Ctrl+[ walk through (px). */
export const FONT_SIZE_STEPS = [
  10, 11, 12, 13, 14, 16, 18, 20, 22, 24, 28, 32, 36, 42, 48, 60, 72,
] as const;

export function stepFontSize(current: number, direction: 1 | -1): number {
  if (direction > 0)
    return (
      FONT_SIZE_STEPS.find((s) => s > current) ??
      (FONT_SIZE_STEPS[FONT_SIZE_STEPS.length - 1] as number)
    );
  const smaller = [...FONT_SIZE_STEPS].reverse().find((s) => s < current);
  return smaller ?? (FONT_SIZE_STEPS[0] as number);
}

export function currentFontSize(editor: Editor, fallback: number): number {
  const raw = editor.getAttributes('textStyle').fontSize as string | undefined;
  const n = raw ? Number.parseFloat(raw) : Number.NaN;
  return Number.isFinite(n) ? n : fallback;
}

/** The shortcuts the plan lists that TipTap does not bind the way we want. */
export const FormatShortcuts = Extension.create<{ defaultFontSize: number }>({
  name: 'formatShortcuts',
  addOptions() {
    return { defaultFontSize: 18 };
  },
  addKeyboardShortcuts() {
    const bump = (dir: 1 | -1) => () => {
      const next = stepFontSize(currentFontSize(this.editor, this.options.defaultFontSize), dir);
      return this.editor.chain().focus().setFontSize(`${next}px`).run();
    };
    return {
      'Mod-Shift-x': () => this.editor.chain().focus().toggleStrike().run(),
      'Mod-]': bump(1),
      'Mod-[': bump(-1),
    };
  },
});

export interface FormatExtensionOptions {
  defaultFontSize?: number;
}

/** The shared TipTap extension set for Compose and Zines. MIT extensions only. */
export function createFormatExtensions({ defaultFontSize = 18 }: FormatExtensionOptions = {}) {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3] },
      code: false,
      codeBlock: false,
      horizontalRule: false,
      strike: { HTMLAttributes: {} },
      link: false,
      trailingNode: false,
    }),
    TextStyleKit.configure({ backgroundColor: false }),
    LetterSpacing,
    TextTransform,
    TextAlign.configure({ types: ['heading', 'paragraph'] }), // Ctrl+Shift+L / E / R / J
    Highlight.configure({ multicolor: true }),
    FormatShortcuts.configure({ defaultFontSize }),
  ];
}

/** Editor props that name the editing surface for assistive tech. Pass as `editorProps` to useEditor. */
export function formatEditorProps(label = 'Text editor') {
  return { attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-label': label } };
}
