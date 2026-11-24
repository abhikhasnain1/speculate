// The selection's toolbar, in a fixed row above the canvas (it never floats over the page text). Its content follows what is selected: the zine format bar for a text
// frame (at once, on selection: with no caret it formats the whole frame, while typing it formats the selected words),
// fit/crop/filter/replace for pictures, source, word style and size for compositions, align/distribute/group for several
// frames. Every frame gets the same three panels, each one icon with its own popover: Colour, Alignment, Properties.
// It stays on one line, every control 32 px tall with an 18 px icon.
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, Popover, toast } from '../../../ui';
import type { Editor } from '@tiptap/core';
import type { Frame, ImageFrame, TextLike } from '../model';
import { finishedSize, isInk } from '../model';
import { fitPassagesOnPage, fitTextOnPage } from './fitText';
import type { TextFrame } from '../model';
import { assetPath } from '../api';
import { useAsset } from '../assets';
import { selectedFrames, useDoc, useFits, useView } from '../store';
import { useSnapUi } from './overlays';
import { act } from './actions';
import { CompositionPicker, GroupPicker } from './SourcePicker';
import { CompContextTools, CompositionContextTools } from './ContextControls';
import { Divider, TBtn } from './ui';
import type { LocalIcon } from './ui';
import { useActiveEditor } from './TextEditor';
import { useWholeFrameEditor } from './textCommit';
import { familyOfBlock, useFrameSizeField, useZineSizeControl } from './fontSize';
import { SizeField } from './SizeField';
import { ZineFormatBar } from './ZineFormatBar';
import { useAddPictures } from './images';
import {
  AlignmentPanelButton,
  BarPopover,
  ColourPanelButton,
  PropertiesPanelButton,
} from './FramePanels';
import { MetaToggles } from './MetaToggles';
import { WordStyle } from './WordStyle';
import { MatchCompose } from './MatchCompose';
import { withoutOwnLook } from '../matchCompose';

function FilterThumb({
  frame,
  filter,
  label,
  onPick,
}: {
  frame: ImageFrame;
  filter: string;
  label: string;
  onPick: () => void;
}) {
  const a = useAsset(frame.asset_id ? assetPath(frame.asset_id, { filter, maxEdge: 160 }) : null);
  return (
    <button
      type="button"
      className={`studio-filter ${frame.filter === filter ? 'is-on' : ''}`}
      onClick={onPick}
      aria-label={`Filter: ${label}`}
      aria-pressed={frame.filter === filter}
    >
      <span className="studio-filter__img">
        {a ? <img src={a.url} alt="" draggable={false} /> : null}
      </span>
      <span>{label}</span>
    </button>
  );
}

/** A toolbar action that moves into the "More" menu when the canvas is too narrow for the full row. */
interface ToolAction {
  id: string;
  label: string;
  local?: LocalIcon;
  shortcut?: string;
  disabledReason?: string;
  run: () => void;
}

/** The actions as a row of toolbar buttons, or, when `compact`, nothing: they are in the "More" menu then. */
function Actions({ actions, compact }: { actions: ToolAction[]; compact: boolean }) {
  if (compact) return null;
  return (
    <>
      {actions.map((a) => (
        <TBtn
          key={a.id}
          label={a.label}
          local={a.local}
          shortcut={a.shortcut}
          disabledReason={a.disabledReason}
          onClick={a.run}
        />
      ))}
    </>
  );
}

/** Everything that does not fit the row on a narrow canvas, one labelled action per line. */
function MoreMenu({ actions }: { actions: ToolAction[] }) {
  const [open, setOpen] = useState(false);
  if (!actions.length) return null;
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      label="More selection tools"
      align="end"
      className="studio-bar-pop"
      trigger={<TBtn label="More" icon="more" pressed={open} data-testid="more-menu" />}
    >
      <div className="studio-pop studio-pop--more" data-no-select="">
        {actions.map((a) => (
          <Button
            key={a.id}
            size="sm"
            variant="ghost"
            shortcut={a.shortcut}
            disabledReason={a.disabledReason}
            onClick={() => {
              setOpen(false);
              a.run();
            }}
          >
            {a.label}
          </Button>
        ))}
      </div>
    </Popover>
  );
}

/** The picture tools used now and then: crop, swap and remove. */
function pictureActions(
  f: ImageFrame,
  addPictures: ReturnType<typeof useAddPictures>,
): ToolAction[] {
  const out: ToolAction[] = [
    {
      id: 'crop',
      label: 'Crop',
      local: 'crop',
      shortcut: 'Enter',
      disabledReason: f.asset_id ? undefined : 'Add a picture first.',
      run: () => useView.getState().set({ cropId: f.id }),
    },
    {
      id: 'replace',
      label: f.asset_id ? 'Replace picture' : 'Choose picture',
      local: 'pages',
      run: () => void addPictures(undefined, { frameId: f.id }),
    },
  ];
  if (f.asset_id)
    out.push({
      id: 'remove',
      label: 'Remove picture',
      local: 'trash',
      run: () => act.removePicture(f.id),
    });
  return out;
}

function ImageTools({ f, compact }: { f: ImageFrame; compact: boolean }) {
  const riso = useDoc((s) => s.zine?.riso);
  const addPictures = useAddPictures();
  const filters = useMemo(() => {
    const out = [
      { id: 'none', label: 'Original' },
      { id: 'mono', label: 'Greyscale' },
    ];
    const inks = riso?.enabled ? riso.inks : ['fluorescent_pink', 'blue'];
    for (const i of inks) out.push({ id: `riso:${i}`, label: `${i.replace(/_/g, ' ')} ink` });
    if (inks.length >= 2) out.push({ id: `duotone:${inks[0]},${inks[1]}`, label: 'Duotone' });
    return out;
  }, [riso]);
  return (
    <>
      <TBtn
        label="Fill the frame"
        local="fit-fill"
        pressed={f.fit === 'cover'}
        onClick={() => act.update({ fit: 'cover' } as Partial<Frame>, 'Fit picture')}
      />
      <TBtn
        label="Show the whole picture"
        local="fit-whole"
        pressed={f.fit === 'contain'}
        onClick={() => act.update({ fit: 'contain' } as Partial<Frame>, 'Fit picture')}
      />
      <Actions actions={pictureActions(f, addPictures)} compact={compact} />
      <BarPopover label="Picture filter" icon="filter" testId="panel-filter">
        <div className="studio-filters">
          {filters.map((x) => (
            <FilterThumb
              key={x.id}
              frame={f}
              filter={x.id}
              label={x.label}
              onPick={() => act.update({ filter: x.id } as Partial<Frame>, 'Picture filter')}
            />
          ))}
        </div>
      </BarPopover>
    </>
  );
}

/** The Auto-fit state of a frame: says the size is fitted, and lets you switch it to a fixed size. */
function AutoFitChip({ f, compact }: { f: TextLike; compact: boolean }) {
  const fit = useFits((s) => s.info[f.id]);
  if (f.fit !== 'auto' || compact) return null;
  return (
    <BarPopover label="Auto-fit" icon="focus" testId="fit-badge">
      <p className="studio-hint">
        The text shrinks to fit the frame, up to the largest size you set in the properties panel.
      </p>
      <Button
        size="sm"
        variant="secondary"
        onClick={() =>
          act.update({ fit: 'fixed', size: fit?.size ?? f.size } as Partial<Frame>, 'Fixed size')
        }
      >
        Switch to fixed size
      </Button>
    </BarPopover>
  );
}

/** The size box for a composition or context frame (a text frame's is in the format bar). */
function FrameSize({ f }: { f: TextLike }) {
  const control = useFrameSizeField(f);
  return <SizeField control={control} />;
}

/** The one thing worth trying when a frame's text does not fit at the smallest size, as a toast button (or none). */
function wayOut(f: TextLike, pageW: number): { label: string; onClick: () => void } | undefined {
  if (f.type === 'context') {
    const plan = fitPassagesOnPage(f, pageW);
    if (!plan?.ok) return undefined;
    return {
      label: `Show the first ${plan.count} passages`,
      onClick: () => {
        act.update(
          plan.patch as Partial<Frame>,
          `Show the first ${plan.count} passages`,
          undefined,
          [f.id],
        );
        toast({
          tone: 'success',
          title: `Showing the first ${plan.count} passages at ${Math.round(plan.sizePt * 10) / 10} pt`,
        });
      },
    };
  }
  if (f.type === 'comp_context' && f.align)
    return {
      label: 'Stop lining rows up',
      onClick: () =>
        act.update({ align: false } as Partial<Frame>, 'Stop lining rows up', undefined, [f.id]),
    };
  return undefined;
}

/** What to do about text that does not fit even at the smallest size, in words that name the way out. */
function noRoomAdvice(f: TextLike, pageW: number): string {
  if (f.type === 'context') {
    const plan = fitPassagesOnPage(f, pageW);
    return plan?.ok
      ? `Show only the first ${plan.count} passages (${Math.round(plan.sizePt * 10) / 10} pt), or make the frame bigger.`
      : 'Not even one passage fits: make the frame bigger or give it a bigger page.';
  }
  if (f.type === 'composition')
    return 'This poem is longer than the page can hold at a readable size. Split it with a page break in Compose, then show one part in each frame (the eye button, Poem part), or give the zine a bigger page.';
  if (f.type === 'comp_context' && f.align)
    return 'The rows stand level with the poem, which ends lower than this frame. Stop lining the rows up, or make the frame as tall as the poem.';
  return 'Make the frame bigger, shorten the text, or give it a bigger page.';
}

/** The text overflows its frame: say so, and offer Fit text, which shrinks it to fit (or says why it cannot). */
function OverflowNote({ f }: { f: TextLike }) {
  const fit = useFits((s) => s.info[f.id]);
  if (!fit?.overflow) return null;
  const run = () => {
    const zine = useDoc.getState().zine;
    if (!zine) return;
    const pageW = finishedSize(zine).w;
    const plan = fitTextOnPage(f, pageW);
    if (!plan) {
      toast({
        tone: 'warning',
        title: 'Could not measure the text',
        description: 'Show the page this frame is on, then try again.',
      });
    } else if (!plan.ok) {
      toast({
        tone: 'warning',
        title: 'The text does not fit, even this small',
        description: `It overflows even at ${plan.minPt} pt. ${noRoomAdvice(f, pageW)}`,
        action: wayOut(f, pageW),
      });
    } else if (!plan.changed) {
      // measured fresh, it fits: the overflow mark was out of date
      useFits.getState().report(f.id, { size: f.size, overflow: false, auto: f.fit === 'auto' });
      toast({
        tone: 'info',
        title: `The text already fits at ${Math.round(plan.sizePt * 10) / 10} pt`,
      });
    } else {
      act.update(plan.patch as Partial<Frame>, 'Fit text', undefined, [f.id]);
      toast({
        tone: 'success',
        title: `Text fitted at ${Math.round(plan.sizePt * 10) / 10} pt`,
      });
    }
  };
  return (
    <Button
      size="sm"
      variant="secondary"
      icon="warning"
      data-testid="fit-text"
      title="This text does not fit its frame. Shrink it to fit."
      onClick={run}
    >
      Fit text
    </Button>
  );
}

/** The three panels every single frame has, then Delete. */
function FramePanels({ f }: { f: Frame }) {
  return (
    <>
      <ColourPanelButton f={f} />
      <AlignmentPanelButton count={1} />
      <PropertiesPanelButton f={f} />
      <TBtn label="Delete" shortcut="Delete" local="trash" onClick={() => act.remove()} />
    </>
  );
}

/** A text frame's tools: formatting (the frame's text as a whole, or the selected words while typing), fit, panels. */
function TextTools({
  frame,
  editor,
  editing,
  inkOnly,
  compact,
}: {
  frame: TextFrame;
  editor: Editor | null;
  editing: boolean;
  inkOnly: boolean;
  /** The row is too wide for the canvas: the fit chip and the size note move away. */
  compact: boolean;
}) {
  const size = useZineSizeControl(frame, editing);
  return (
    <>
      <ZineFormatBar
        editor={editor}
        size={size}
        defaultFontFamily={familyOfBlock(frame.block.font)}
        hideNote={compact}
        inkOnly={inkOnly}
        features={{ lists: true }}
        compact
      />
      <Divider />
      <AutoFitChip f={frame} compact={compact} />
      <OverflowNote f={frame} />
      <FramePanels f={frame} />
    </>
  );
}

function MultiTools() {
  return (
    <>
      <AlignmentPanelButton count={useDoc.getState().selection.length} />
      <TBtn label="Group" shortcut="Mod+G" local="group" onClick={() => act.group()} />
      <Divider />
      <TBtn label="Delete" shortcut="Delete" local="trash" onClick={() => act.remove()} />
    </>
  );
}

/** A frame that is locked: nothing in the toolbar may change it, so it offers the way out. */
function LockedTools({ f }: { f: Frame }) {
  return (
    <>
      <Badge tone="neutral">Locked</Badge>
      <span className="studio-hint studio-ctx__hint">Unlock to edit or move this frame.</span>
      <Button size="sm" variant="secondary" onClick={() => act.lock(false, [f.id])}>
        Unlock
      </Button>
    </>
  );
}

/**
 * The width the row wants. The row is clamped to the canvas and its text bar shrinks to fit (spilling its controls over
 * their neighbours), so what the row wants is its own width plus what the bar spills.
 */
function intrinsicWidth(el: HTMLElement): number {
  const bar = el.querySelector<HTMLElement>('.sp-format');
  return (
    Math.max(el.offsetWidth, el.scrollWidth) +
    (bar ? Math.max(0, bar.scrollWidth - bar.clientWidth) : 0)
  );
}

export function ContextToolbar() {
  const pages = useDoc((s) => s.pages);
  const pageIndex = useDoc((s) => s.pageIndex);
  const selection = useDoc((s) => s.selection);
  const editingId = useView((s) => s.editingId);
  const cropId = useView((s) => s.cropId);
  const previewMode = useView((s) => s.previewMode);
  const editor = useActiveEditor((s) => s.editor);
  const busy = useSnapUi((s) => s.pageIndex >= 0);
  const ref = useRef<HTMLDivElement>(null);
  // When the row is wider than the canvas leaves room for, the rarely used actions move into a "More" menu.
  const [compact, setCompact] = useState(false);
  const fullWidth = useRef(0);
  const sizeKey = useRef('');
  const [resized, setResized] = useState(0);
  const frames = useMemo(
    () => selectedFrames({ pages, pageIndex, selection }),
    [pages, pageIndex, selection],
  );
  const riso = useDoc((s) => s.zine?.riso);
  const addPictures = useAddPictures();
  const single = frames.length === 1 ? frames[0]! : null;
  const textFrame = single && single.type === 'text' ? single : null;
  const editingText = !!textFrame && editingId === textFrame.id;
  // No caret: the toolbar formats the whole frame through a hidden editor; with a caret it is the live editor's.
  const wholeEditor = useWholeFrameEditor(textFrame && !textFrame.locked ? textFrame : null);
  const formatEditor: Editor | null = editingText ? editor : wholeEditor;

  // The row is fixed: only its content changes. When the full row is wider than the row it sits in, the rarely used
  // actions move into a "More" menu (compact), and come back when there is room again.
  useLayoutEffect(() => {
    const row = ref.current?.parentElement;
    if (!row || !ref.current) return;
    const avail = Math.max(120, row.clientWidth - 16);
    const w = intrinsicWidth(ref.current);
    // The full row is measured once per selection; the row is compact for as long as it would not fit.
    const key = `${frames.map((f) => f.id).join()}|${editingId ?? ''}`;
    if (key !== sizeKey.current) {
      sizeKey.current = key;
      fullWidth.current = 0;
      if (compact) {
        setCompact(false);
        return;
      }
    }
    if (!compact) fullWidth.current = w;
    if (!compact && w > avail) {
      setCompact(true);
      return;
    }
    if (compact && fullWidth.current > 0 && fullWidth.current <= avail) setCompact(false);
  }, [frames, editingId, pages, previewMode, compact, resized]);

  // The canvas can change size (window, side panel) and the row can change width (a badge appears): place it again.
  useLayoutEffect(() => {
    const toolbar = ref.current;
    if (!toolbar || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setResized((n) => n + 1));
    if (toolbar.parentElement) ro.observe(toolbar.parentElement);
    ro.observe(toolbar);
    return () => ro.disconnect();
  }, [frames.length]);

  if (!frames.length || cropId || previewMode !== 'none' || busy) return null;

  return (
    <div
      ref={ref}
      className="studio-ctx"
      role="toolbar"
      aria-label="Selection tools"
      data-testid="context-toolbar"
      data-no-select=""
    >
      {single?.locked ? (
        <LockedTools f={single} />
      ) : textFrame ? (
        <TextTools
          frame={textFrame}
          editor={formatEditor}
          editing={editingText}
          inkOnly={!!riso?.enabled}
          compact={compact}
        />
      ) : single ? (
        <>
          {single.type === 'image' ? <ImageTools f={single} compact={compact} /> : null}
          {single.type === 'composition' ? (
            <>
              <CompositionPicker
                value={single.variant_id}
                onPick={(id, rev) =>
                  // a composition picked here starts as Compose has it: no effects or text look left from the last one
                  act.update(
                    (x) =>
                      ({
                        ...withoutOwnLook(x as TextLike),
                        variant_id: id,
                        revision: rev,
                        page: 0,
                      }) as Partial<Frame>,
                    'Choose composition',
                  )
                }
              />
              <CompositionContextTools f={single} />
            </>
          ) : null}
          {single.type === 'comp_context' ? (
            <>
              <CompContextTools f={single} compact={compact} />
            </>
          ) : null}
          {single.type === 'context' ? (
            <GroupPicker
              value={single.group_id}
              onPick={(id) => act.update({ group_id: id } as Partial<Frame>, 'Choose group')}
            />
          ) : null}
          {single.type === 'composition' || single.type === 'context' ? (
            <>
              <WordStyle f={single} compact={compact} />
              <Divider />
              <FrameSize f={single} />
              <AutoFitChip f={single} compact={compact} />
              <OverflowNote f={single} />
              <MetaToggles f={single} />
              <MatchCompose f={single} />
              <Divider />
            </>
          ) : null}
          {single.type === 'comp_context' ? (
            // A Context frame starts in the composition's text style and effects (its Effects button edits an override).
            <>
              <Divider />
              <FrameSize f={single} />
              <AutoFitChip f={single} compact={compact} />
              <OverflowNote f={single} />
              <MetaToggles f={single} />
              <MatchCompose f={single} />
              <Divider />
            </>
          ) : null}
          {compact && single.type === 'image' ? (
            <MoreMenu actions={pictureActions(single, addPictures)} />
          ) : null}
          <FramePanels f={single} />
        </>
      ) : (
        <MultiTools />
      )}
    </div>
  );
}

export { isInk };
