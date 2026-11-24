export {
  FormatBar,
  RichTextEditor,
  DEFAULT_PRESETS,
  FONT_FAMILIES,
  collectTextStyle,
} from './FormatBar';
export type { FormatBarProps, StylePreset, RichTextEditorProps } from './FormatBar';
export {
  createFormatExtensions,
  formatEditorProps,
  stepFontSize,
  FONT_SIZE_STEPS,
  currentFontSize,
} from './extensions';
export type { TextCase } from './extensions';
export { useEditor } from '@tiptap/react';
