import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import type { Editor } from '@tiptap/core';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { IconButton } from '../IconButton';
import { Select } from '../Select';
import { Menu } from '../Menu';
import type { MenuAction } from '../Menu';
import { Popover } from '../Popover';
import { SwatchPicker } from '../SwatchPicker';
import { Button } from '../Button';
import { cx } from '../cx';
import {
  createFormatExtensions,
  currentFontSize,
  formatEditorProps,
  stepFontSize,
} from './extensions';
import type { TextCase } from './extensions';

export interface StylePreset {
  id: string;
  label: string;
  isActive: (editor: Editor) => boolean;
  apply: (editor: Editor) => void;
}

export const DEFAULT_PRESETS: readonly StylePreset[] = [
  {
    id: 'body',
    label: 'Body',
    isActive: (e) => e.isActive('paragraph') && !e.isActive('blockquote'),
    apply: (e) => e.chain().focus().setParagraph().run(),
  },
  {
    id: 'title',
    label: 'Title',
    isActive: (e) => e.isActive('heading', { level: 1 }),
    apply: (e) => e.chain().focus().setHeading({ level: 1 }).run(),
  },
  {
    id: 'heading',
    label: 'Heading',
    isActive: (e) => e.isActive('heading', { level: 2 }),
    apply: (e) => e.chain().focus().setHeading({ level: 2 }).run(),
  },
  {
    id: 'subheading',
    label: 'Subheading',
    isActive: (e) => e.isActive('heading', { level: 3 }),
    apply: (e) => e.chain().focus().setHeading({ level: 3 }).run(),
  },
  {
    id: 'quote',
    label: 'Quote',
    isActive: (e) => e.isActive('blockquote'),
    apply: (e) => e.chain().focus().setParagraph().toggleBlockquote().run(),
  },
];

export const FONT_FAMILIES = [
  { value: 'Inter', label: 'Inter' },
  { value: 'Newsreader', label: 'Newsreader' },
  { value: 'Fraunces', label: 'Fraunces' },
  { value: 'JetBrains Mono', label: 'JetBrains Mono' },
] as const;

const LINE_SPACING = [
  { id: '1', label: 'Tight (1.0)' },
  { id: '1.25', label: 'Snug (1.25)' },
  { id: '1.5', label: 'Normal (1.5)' },
  { id: '1.75', label: 'Relaxed (1.75)' },
  { id: '2', label: 'Double (2.0)' },
] as const;
const LETTER_SPACING = [
  { id: '-0.02em', label: 'Tighter' },
  { id: '0em', label: 'Normal' },
  { id: '0.04em', label: 'Wide' },
  { id: '0.1em', label: 'Wider' },
] as const;
const CASES: ReadonlyArray<{ id: TextCase; label: string }> = [
  { id: 'none', label: 'As typed' },
  { id: 'uppercase', label: 'UPPERCASE' },
  { id: 'lowercase', label: 'lowercase' },
  // eslint-disable-next-line speculate/sentence-case -- the example of the transform itself
  { id: 'capitalize', label: 'Capitalize Each Word' },
];

/** Values of a textStyle attribute across the selection. More than one distinct value means "mixed". */
export function collectTextStyle(editor: Editor, attr: string): string[] {
  const { from, to, empty } = editor.state.selection;
  if (empty) return [String(editor.getAttributes('textStyle')[attr] ?? '')];
  const values = new Set<string>();
  editor.state.doc.nodesBetween(from, to, (node) => {
    if (!node.isText) return;
    const mark = node.marks.find((m) => m.type.name === 'textStyle');
    values.add(String(mark?.attrs[attr] ?? ''));
  });
  return values.size ? [...values] : [''];
}

function readState(editor: Editor, presets: readonly StylePreset[], defaultSize: number) {
  const one = (attr: string) => {
    const v = collectTextStyle(editor, attr);
    return { value: v.length === 1 ? (v[0] as string) : '', mixed: v.length > 1 };
  };
  const family = one('fontFamily');
  const size = one('fontSize');
  const lineHeight = one('lineHeight');
  const letterSpacing = one('letterSpacing');
  const textCase = one('textTransform');
  const align =
    (['left', 'center', 'right', 'justify'] as const).find((a) =>
      editor.isActive({ textAlign: a }),
    ) ?? 'left';
  return {
    preset: presets.find((p) => p.isActive(editor))?.id ?? '',
    family,
    size: { ...size, px: size.value ? Number.parseFloat(size.value) : defaultSize },
    lineHeight,
    letterSpacing,
    textCase,
    bold: editor.isActive('bold'),
    italic: editor.isActive('italic'),
    underline: editor.isActive('underline'),
    strike: editor.isActive('strike'),
    color: (editor.getAttributes('textStyle').color as string | undefined) ?? '',
    highlight: (editor.getAttributes('highlight').color as string | undefined) ?? '',
    align,
    bulletList: editor.isActive('bulletList'),
    orderedList: editor.isActive('orderedList'),
  };
}

export interface FormatBarProps {
  editor: Editor | null;
  /** Zines show list controls; Compose does not. */
  features?: { lists?: boolean };
  presets?: readonly StylePreset[];
  /** Base size shown when no explicit size is set (px). */
  defaultFontSize?: number;
  /** Riso mode: colour pickers offer inks only. */
  inkOnly?: boolean;
  recentColors?: readonly string[];
  onColorUsed?: (hex: string) => void;
  /** Force the collapsed layout (otherwise measured). */
  compact?: boolean;
  /** Width under which the secondary controls fold into "More formatting". */
  collapseBelow?: number;
  className?: string;
}

const ALIGNS = [
  { id: 'left', icon: 'align-left', label: 'Align left', shortcut: 'Mod+Shift+L' },
  { id: 'center', icon: 'align-center', label: 'Align centre', shortcut: 'Mod+Shift+E' },
  { id: 'right', icon: 'align-right', label: 'Align right', shortcut: 'Mod+Shift+R' },
  { id: 'justify', icon: 'align-justify', label: 'Justify', shortcut: 'Mod+Shift+J' },
] as const;

function useBarWidth(ref: React.RefObject<HTMLElement | null>, fallback: number) {
  const [w, setW] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth > 0) setW(el.clientWidth);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

/** The TipTap-bound toolbar shared by Compose and Zines. */
export function FormatBar({
  editor,
  features = {},
  presets = DEFAULT_PRESETS,
  defaultFontSize = 18,
  inkOnly,
  recentColors,
  onColorUsed,
  compact,
  collapseBelow = 820,
  className,
}: FormatBarProps) {
  const root = useRef<HTMLDivElement>(null);
  const width = useBarWidth(root, 1200);
  const folded = compact ?? width < collapseBelow;

  const st = useEditorState({
    editor,
    selector: ({ editor: e }) => (e ? readState(e, presets, defaultFontSize) : null),
  });
  const [sizeDraft, setSizeDraftState] = useState<string | null>(null);
  // The draft also lives in a ref, so a blur that lands before React re-renders still sees what was typed.
  const draftRef = useRef<string | null>(null);
  const setSizeDraft = (v: string | null) => {
    draftRef.current = v;
    setSizeDraftState(v);
  };

  const menuFor = <T extends string>(
    options: ReadonlyArray<{ id: T; label: string }>,
    current: string,
  ): MenuAction[] =>
    options.map((o) => ({
      id: o.id,
      label: o.label,
      icon: o.id === current ? ('check' as const) : undefined,
    }));

  const lineMenu = useMemo(
    () => menuFor(LINE_SPACING, st?.lineHeight.value ?? ''),
    [st?.lineHeight.value],
  );
  const letterMenu = useMemo(
    () => menuFor(LETTER_SPACING, st?.letterSpacing.value ?? ''),
    [st?.letterSpacing.value],
  );
  const caseMenu = useMemo(
    () => menuFor(CASES, st?.textCase.value || 'none'),
    [st?.textCase.value],
  );

  if (!editor || !st) {
    return (
      <div
        className={cx('sp-format', className)}
        role="toolbar"
        aria-label="Text formatting"
        aria-disabled="true"
        ref={root}
      />
    );
  }
  const ed = editor;

  const setSize = (px: number) => {
    const clamped = Math.max(6, Math.min(200, Math.round(px)));
    ed.chain().focus().setFontSize(`${clamped}px`).run();
    setSizeDraft(null);
  };

  /** Apply what was typed in the size box (once): on Enter, and when focus leaves the box without Enter. */
  const commitSize = (focus: boolean) => {
    const typed = draftRef.current;
    setSizeDraft(null);
    if (typed === null) return;
    const n = Number.parseFloat(typed.replace(',', '.'));
    if (!Number.isFinite(n)) return;
    const clamped = Math.max(6, Math.min(200, Math.round(n)));
    const chain = ed.chain();
    (focus ? chain.focus() : chain).setFontSize(`${clamped}px`).run();
  };

  const sizeShown = sizeDraft ?? (st.size.mixed ? '–' : String(Math.round(st.size.px)));

  const colourPopover = (kind: 'color' | 'highlight') => {
    const isColour = kind === 'color';
    const value = isColour ? st.color || '#1c1a17' : st.highlight || '#ffe800';
    return (
      <Popover
        label={isColour ? 'Text colour' : 'Highlight colour'}
        trigger={
          <IconButton
            icon={isColour ? 'text-color' : 'highlight'}
            label={isColour ? 'Text colour' : 'Highlight'}
            size="md"
            style={{
              ['--swatch' as string]: (isColour ? st.color : st.highlight) || 'transparent',
            }}
            className="sp-format__swatchbtn"
          />
        }
      >
        <SwatchPicker
          label={isColour ? 'Text colour' : 'Highlight colour'}
          value={value}
          recent={recentColors}
          inkOnly={inkOnly}
          onChange={(hex) => {
            if (isColour) ed.chain().focus().setColor(hex).run();
            else ed.chain().focus().setHighlight({ color: hex }).run();
            onColorUsed?.(hex);
          }}
        />
        <Button
          size="sm"
          variant="ghost"
          onClick={() =>
            isColour
              ? ed.chain().focus().unsetColor().run()
              : ed.chain().focus().unsetHighlight().run()
          }
        >
          {isColour ? 'Default colour' : 'No highlight'}
        </Button>
      </Popover>
    );
  };

  const groups = {
    preset: (
      <Select
        key="preset"
        label="Text style"
        size="sm"
        value={st.preset}
        placeholder="–"
        options={presets.map((p) => ({ value: p.id, label: p.label }))}
        onValueChange={(id) => presets.find((p) => p.id === id)?.apply(ed)}
      />
    ),
    family: (
      <Select
        key="family"
        label="Font"
        size="sm"
        className="sp-format__family"
        value={st.family.mixed ? '' : st.family.value || 'Newsreader'}
        placeholder="–"
        options={FONT_FAMILIES}
        onValueChange={(v) => ed.chain().focus().setFontFamily(v).run()}
      />
    ),
    size: (
      <div key="size" className="sp-format__size" role="group" aria-label="Font size">
        <IconButton
          icon="minus"
          size="sm"
          label="Smaller"
          shortcut="Mod+["
          onClick={() => setSize(stepFontSize(currentFontSize(ed, defaultFontSize), -1))}
        />
        <input
          className="sp-format__sizeinput"
          aria-label="Size in pixels"
          inputMode="numeric"
          value={sizeShown}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setSizeDraft(e.target.value)}
          onBlur={() => commitSize(false)}
          onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitSize(true);
              ed.commands.focus();
            } else if (e.key === 'Escape') {
              setSizeDraft(null);
            }
          }}
        />
        <IconButton
          icon="plus"
          size="sm"
          label="Larger"
          shortcut="Mod+]"
          onClick={() => setSize(stepFontSize(currentFontSize(ed, defaultFontSize), 1))}
        />
      </div>
    ),
    marks: (
      <div key="marks" className="sp-format__group" role="group" aria-label="Character style">
        <IconButton
          icon="bold"
          label="Bold"
          shortcut="Mod+B"
          pressed={st.bold}
          onClick={() => ed.chain().focus().toggleBold().run()}
        />
        <IconButton
          icon="italic"
          label="Italic"
          shortcut="Mod+I"
          pressed={st.italic}
          onClick={() => ed.chain().focus().toggleItalic().run()}
        />
        <IconButton
          icon="underline"
          label="Underline"
          shortcut="Mod+U"
          pressed={st.underline}
          onClick={() => ed.chain().focus().toggleUnderline().run()}
        />
        <IconButton
          icon="strikethrough"
          label="Strikethrough"
          shortcut="Mod+Shift+X"
          pressed={st.strike}
          onClick={() => ed.chain().focus().toggleStrike().run()}
        />
      </div>
    ),
    colours: (
      <div key="colours" className="sp-format__group" role="group" aria-label="Colour">
        {colourPopover('color')}
        {colourPopover('highlight')}
      </div>
    ),
    align: (
      <div key="align" className="sp-format__group" role="group" aria-label="Alignment">
        {ALIGNS.map((a) => (
          <IconButton
            key={a.id}
            icon={a.icon}
            label={a.label}
            shortcut={a.shortcut}
            pressed={st.align === a.id}
            onClick={() => ed.chain().focus().setTextAlign(a.id).run()}
          />
        ))}
      </div>
    ),
    spacing: (
      <div key="spacing" className="sp-format__group" role="group" aria-label="Spacing and case">
        <Menu actions={lineMenu} onAction={(id) => ed.chain().focus().setLineHeight(id).run()}>
          <IconButton
            icon="line-spacing"
            label={`Line spacing${st.lineHeight.mixed ? ': mixed' : ''}`}
          />
        </Menu>
        <Menu
          actions={letterMenu}
          onAction={(id) =>
            id === '0em'
              ? ed.chain().focus().unsetLetterSpacing().run()
              : ed.chain().focus().setLetterSpacing(id).run()
          }
        >
          <IconButton
            icon="letter-spacing"
            label={`Letter spacing${st.letterSpacing.mixed ? ': mixed' : ''}`}
          />
        </Menu>
        <Menu
          actions={caseMenu}
          onAction={(id) =>
            ed
              .chain()
              .focus()
              .setTextCase(id as TextCase)
              .run()
          }
        >
          <IconButton icon="case" label={`Letter case${st.textCase.mixed ? ': mixed' : ''}`} />
        </Menu>
      </div>
    ),
    lists: features.lists ? (
      <div key="lists" className="sp-format__group" role="group" aria-label="Lists">
        <IconButton
          icon="list-bulleted"
          label="Bulleted list"
          shortcut="Mod+Shift+8"
          pressed={st.bulletList}
          onClick={() => ed.chain().focus().toggleBulletList().run()}
        />
        <IconButton
          icon="list-numbered"
          label="Numbered list"
          shortcut="Mod+Shift+7"
          pressed={st.orderedList}
          onClick={() => ed.chain().focus().toggleOrderedList().run()}
        />
      </div>
    ) : null,
    clear: (
      <IconButton
        key="clear"
        icon="clear-format"
        label="Clear formatting"
        onClick={() => ed.chain().focus().unsetAllMarks().clearNodes().unsetTextAlign().run()}
      />
    ),
  };

  const primary: ReactNode[] = [
    groups.preset,
    groups.family,
    groups.size,
    groups.marks,
    groups.colours,
  ];
  const secondary: ReactNode[] = [groups.align, groups.spacing, groups.lists, groups.clear];
  const sep = (k: string) => <span key={k} className="sp-format__sep" aria-hidden="true" />;

  const onToolbarKeys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const t = e.target as HTMLElement;
    if (t.tagName === 'INPUT') return;
    const nodes = [
      ...(root.current?.querySelectorAll<HTMLElement>(
        'button:not([aria-disabled=true]),[role=combobox]',
      ) ?? []),
    ];
    const i = nodes.indexOf(t);
    if (i < 0) return;
    e.preventDefault();
    nodes[(i + (e.key === 'ArrowRight' ? 1 : nodes.length - 1)) % nodes.length]?.focus();
  };

  return (
    <div
      ref={root}
      className={cx('sp-format', folded && 'sp-format--folded', className)}
      role="toolbar"
      aria-label="Text formatting"
      onMouseDown={(e) => {
        // keep the editor selection while using the bar (inputs and selects excepted)
        const t = e.target as HTMLElement;
        if (!t.closest('input,[role=combobox],[role=option]')) {
          e.preventDefault();
          commitSize(false); // the buttons do not take focus, so the size box would not blur
        }
      }}
      onKeyDown={onToolbarKeys}
    >
      {primary}
      {folded ? (
        <Popover
          label="More formatting"
          align="end"
          trigger={<IconButton icon="more" label="More formatting" />}
          className="sp-format__more"
        >
          <div className="sp-format__morebody">{secondary}</div>
        </Popover>
      ) : (
        <>
          {sep('s1')}
          {secondary}
        </>
      )}
    </div>
  );
}

export interface RichTextEditorProps {
  editor: Editor | null;
  className?: string;
  /** Accessible name of the editing surface. */
  label?: string;
}

/** The editing surface. Reading type (Newsreader) by default; the engine format layer sits behind it. */
export function RichTextEditor({ editor, className, label = 'Text editor' }: RichTextEditorProps) {
  return <EditorContent editor={editor} className={cx('sp-rte', className)} data-label={label} />;
}

export { useEditor, createFormatExtensions, formatEditorProps };
