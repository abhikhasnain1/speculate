// The zine studio's text toolbar: the shared FormatBar's controls (same classes, labels and keys), with a font size that
// is in points and means what it says. The shared bar's size is pixels of the editor, which for a zine is neither what
// the frame's size is nor what the page prints: here the host decides what the number is (see ZineSizeControl).
import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import type { Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';
import { Button, Menu, Popover, Select, SwatchPicker, cx } from '../../../ui';
import type { MenuAction } from '../../../ui';
import { collectTextStyle, DEFAULT_PRESETS, FONT_FAMILIES } from '../../../ui';
import type { StylePreset } from '../../../ui';
import type { TextCase } from '../../../ui';
import { SizeField } from './SizeField';
import { TBtn } from './ui';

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

function readState(editor: Editor, presets: readonly StylePreset[]) {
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
    size,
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

/** What the size control shows and does: the frame's size in points, or the selected words' size relative to it. */
export interface ZineSizeControl {
  /** What to show for the current selection: points (null when the selection mixes sizes) and a note such as "fitted". */
  read: (editor: Editor) => { value: number | null; note?: string };
  /** Apply a size typed by the person, in points. */
  set: (editor: Editor, pt: number) => void;
  /** Step up or down one notch. */
  step: (editor: Editor, dir: 1 | -1) => void;
}

export interface ZineFormatBarProps {
  editor: Editor | null;
  size: ZineSizeControl;
  /** The font shown when the selection has none of its own: the block's font, as one of FONT_FAMILIES' values. */
  defaultFontFamily?: string;
  /** Leave the size note ("fitted") out of the row (it stays in the box's tooltip): the row is tight. */
  hideNote?: boolean;
  /** Zines show list controls; Compose does not. */
  features?: { lists?: boolean };
  presets?: readonly StylePreset[];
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
export function ZineFormatBar({
  editor,
  features = {},
  presets = DEFAULT_PRESETS,
  size: sizeCtl,
  defaultFontFamily = 'Newsreader',
  hideNote,
  inkOnly,
  recentColors,
  onColorUsed,
  compact,
  collapseBelow = 820,
  className,
}: ZineFormatBarProps) {
  const root = useRef<HTMLDivElement>(null);
  const width = useBarWidth(root, 1200);
  const folded = compact ?? width < collapseBelow;

  const st = useEditorState({
    editor,
    selector: ({ editor: e }) => (e ? readState(e, presets) : null),
  });
  // What is typed in the size box lands before a toolbar button takes the click (the buttons do not take focus).
  const commitSizeRef = useRef<(() => void) | null>(null);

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

  const shown = sizeCtl.read(ed);

  const colourPopover = (kind: 'color' | 'highlight') => {
    const isColour = kind === 'color';
    const value = isColour ? st.color || '#1c1a17' : st.highlight || '#ffe800';
    return (
      <Popover
        label={isColour ? 'Text colour' : 'Highlight colour'}
        trigger={
          <TBtn
            icon={isColour ? 'text-color' : 'highlight'}
            label={isColour ? 'Text colour' : 'Highlight'}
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
        value={st.family.mixed ? '' : st.family.value || defaultFontFamily}
        placeholder="–"
        options={FONT_FAMILIES}
        onValueChange={(v) => ed.chain().focus().setFontFamily(v).run()}
      />
    ),
    size: (
      <SizeField
        key="size"
        control={{
          value: shown.value,
          note: shown.note,
          set: (pt) => sizeCtl.set(ed, pt),
          step: (dir) => sizeCtl.step(ed, dir),
        }}
        hideNote={hideNote}
        commitRef={commitSizeRef}
        onEnter={(input) => {
          // With a caret the words get the focus back; on a selected frame the hidden editor has no screen, so let go
          // of the box (else Undo would undo the typing in it, not the size).
          if (ed.view.dom.isConnected) ed.commands.focus();
          else input.blur();
        }}
      />
    ),
    marks: (
      <div key="marks" className="sp-format__group" role="group" aria-label="Character style">
        <TBtn
          icon="bold"
          label="Bold"
          shortcut="Mod+B"
          pressed={st.bold}
          onClick={() => ed.chain().focus().toggleBold().run()}
        />
        <TBtn
          icon="italic"
          label="Italic"
          shortcut="Mod+I"
          pressed={st.italic}
          onClick={() => ed.chain().focus().toggleItalic().run()}
        />
        <TBtn
          icon="underline"
          label="Underline"
          shortcut="Mod+U"
          pressed={st.underline}
          onClick={() => ed.chain().focus().toggleUnderline().run()}
        />
        <TBtn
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
          <TBtn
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
          <TBtn icon="line-spacing" label={`Line spacing${st.lineHeight.mixed ? ': mixed' : ''}`} />
        </Menu>
        <Menu
          actions={letterMenu}
          onAction={(id) =>
            id === '0em'
              ? ed.chain().focus().unsetLetterSpacing().run()
              : ed.chain().focus().setLetterSpacing(id).run()
          }
        >
          <TBtn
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
          <TBtn icon="case" label={`Letter case${st.textCase.mixed ? ': mixed' : ''}`} />
        </Menu>
      </div>
    ),
    lists: features.lists ? (
      <div key="lists" className="sp-format__group" role="group" aria-label="Lists">
        <TBtn
          icon="list-bulleted"
          label="Bulleted list"
          shortcut="Mod+Shift+8"
          pressed={st.bulletList}
          onClick={() => ed.chain().focus().toggleBulletList().run()}
        />
        <TBtn
          icon="list-numbered"
          label="Numbered list"
          shortcut="Mod+Shift+7"
          pressed={st.orderedList}
          onClick={() => ed.chain().focus().toggleOrderedList().run()}
        />
      </div>
    ) : null,
    clear: (
      <TBtn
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
          // the buttons do not take focus, so the size box would not blur: what was typed in it lands now
          commitSizeRef.current?.();
        }
      }}
      onKeyDown={onToolbarKeys}
    >
      {primary}
      {folded ? (
        <Popover
          label="More formatting"
          align="end"
          trigger={<TBtn icon="more" label="More formatting" />}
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
