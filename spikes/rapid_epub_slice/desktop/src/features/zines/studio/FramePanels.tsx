// The three frame panels of the context toolbar: Colour, Alignment and Properties. Each is one icon button with its own
// compact popover, anchored to the button. Popovers keep one size at every canvas zoom (they live outside the scaled
// page), flip and shift to stay on the screen, and scroll inside when the screen is short.
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Button, Popover, Segmented, Slider, Switch } from '../../../ui';
import type { Frame, ImageFrame, ShapeFrame, TextLike } from '../model';
import { boxFromMm, boxToMm, finishedSize, isTextLike, ptToU, uToPt } from '../model';
import { useDoc } from '../store';
import { act } from './actions';
import { ColourPanel } from './ColourControl';
import { NumField, wrapDegrees } from './NumField';
import { copySelectionStyle, hasCopiedStyle, pasteSelectionStyle } from './quickMenu';
import { TBtn } from './ui';
import type { LocalIcon } from './ui';

/** One toolbar icon that opens one popover: the shape every panel button in the studio has. */
export function BarPopover({
  label,
  tip,
  icon,
  local,
  testId,
  children,
  align = 'start',
  pressed,
}: {
  label: string;
  /** The tooltip, when it says more than the accessible name. */
  tip?: string;
  icon?: Parameters<typeof TBtn>[0]['icon'];
  local?: LocalIcon;
  testId?: string;
  children: ReactNode;
  align?: 'start' | 'center' | 'end';
  pressed?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      label={label}
      align={align}
      className="studio-bar-pop"
      initialFocus="panel"
      trigger={
        <TBtn
          label={label}
          tip={tip}
          icon={icon}
          local={local}
          pressed={pressed ?? open}
          data-testid={testId}
        />
      }
    >
      <div className="studio-bar-pop__body" data-no-select="">
        {children}
      </div>
    </Popover>
  );
}

function PanelSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="studio-bar-pop__sec" aria-label={title}>
      <h3 className="studio-bar-pop__h">{title}</h3>
      {children}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------------------ Colour
/** The frame's colours. The words' own colour is in the text bar; this is the frame as an object. */
export function ColourPanelButton({ f }: { f: Frame }) {
  const riso = useDoc((s) => s.zine?.riso);
  return (
    <BarPopover label="Colour" icon="palette" testId="panel-colour">
      {f.type === 'composition' || f.type === 'context' ? <TextColourSection f={f} /> : null}
      {isTextLike(f) ? (
        <>
          <PanelSection title="Panel fill">
            <ColourPanel
              label="Panel fill"
              value={f.fill}
              onChange={(c) => act.update({ fill: c } as Partial<Frame>, 'Panel fill')}
              allowNone
            />
          </PanelSection>
          <PanelSection title="Panel stroke">
            <ColourPanel
              label="Panel stroke"
              value={f.stroke}
              onChange={(c) =>
                act.update(
                  { stroke: c, stroke_w: f.stroke_w || 1 } as Partial<Frame>,
                  'Panel stroke',
                )
              }
              allowNone
            />
          </PanelSection>
        </>
      ) : null}
      {f.type === 'image' ? (
        <PanelSection title="Outline">
          <ColourPanel
            label="Outline"
            value={f.stroke}
            onChange={(c) =>
              act.update(
                {
                  stroke: c,
                  stroke_w: (f as ImageFrame).stroke_w || 1,
                } as Partial<Frame>,
                'Outline colour',
              )
            }
            allowNone
          />
        </PanelSection>
      ) : null}
      {f.type === 'shape' ? (
        <>
          {(f as ShapeFrame).kind !== 'line' ? (
            <PanelSection title="Fill">
              <ColourPanel
                label="Fill"
                value={(f as ShapeFrame).fill}
                onChange={(c) => act.update({ fill: c } as Partial<Frame>, 'Shape fill')}
                allowNone
              />
            </PanelSection>
          ) : null}
          <PanelSection title="Stroke">
            <ColourPanel
              label="Stroke"
              value={(f as ShapeFrame).stroke}
              onChange={(c) => act.update({ stroke: c } as Partial<Frame>, 'Shape stroke')}
              allowNone={(f as ShapeFrame).kind !== 'line'}
            />
          </PanelSection>
        </>
      ) : null}
      {riso?.enabled ? (
        <p className="studio-hint">This zine prints in Riso inks: pick from its inks.</p>
      ) : null}
    </BarPopover>
  );
}

function TextColourSection({ f }: { f: TextLike }) {
  const riso = useDoc((s) => s.zine?.riso);
  return (
    <PanelSection title="Text colour">
      <ColourPanel
        label="Text colour"
        value={
          f.block.color ??
          (riso?.enabled && riso.inks[0] ? { ink: riso.inks[0], tint: 100 } : '#111111')
        }
        onChange={(c) =>
          act.update(
            (x) =>
              ({
                block: { ...(x as TextLike).block, ...(c ? { color: c } : {}) },
              }) as Partial<Frame>,
            'Text colour',
          )
        }
      />
    </PanelSection>
  );
}

// -------------------------------------------------------------------------------------------------------- Alignment
const ALIGN_TO: {
  to: 'left' | 'centre' | 'right' | 'top' | 'middle' | 'bottom';
  label: string;
  icon: LocalIcon;
}[] = [
  { to: 'left', label: 'Align left', icon: 'align-l' },
  { to: 'centre', label: 'Align centres', icon: 'align-c' },
  { to: 'right', label: 'Align right', icon: 'align-r' },
  { to: 'top', label: 'Align top', icon: 'align-t' },
  { to: 'middle', label: 'Align middles', icon: 'align-m' },
  { to: 'bottom', label: 'Align bottom', icon: 'align-b' },
];

/** Align, distribute, match size and layer order: where the frame sits against the page, the others, and the stack. */
export function AlignmentPanelButton({ count }: { count: number }) {
  const many = count > 1;
  const three = count >= 3;
  return (
    <BarPopover label="Alignment" local="arrange" testId="panel-alignment">
      <PanelSection title={many ? 'Align to each other' : 'Align to page'}>
        <div className="studio-bar-pop__row">
          {ALIGN_TO.map((a) => (
            <TBtn key={a.to} label={a.label} local={a.icon} onClick={() => act.align(a.to)} />
          ))}
        </div>
      </PanelSection>
      {many ? (
        <>
          <PanelSection title="Distribute">
            <div className="studio-bar-pop__row">
              <TBtn
                label="Distribute horizontally"
                local="dist-h"
                disabledReason={three ? undefined : 'Select three or more frames.'}
                onClick={() => act.distribute('x')}
              />
              <TBtn
                label="Distribute vertically"
                local="dist-v"
                disabledReason={three ? undefined : 'Select three or more frames.'}
                onClick={() => act.distribute('y')}
              />
            </div>
          </PanelSection>
          <PanelSection title="Match size">
            <div className="studio-bar-pop__row">
              <TBtn label="Match width" local="match-w" onClick={() => act.matchSize('w')} />
              <TBtn label="Match height" local="match-h" onClick={() => act.matchSize('h')} />
              <TBtn label="Match size" local="match-wh" onClick={() => act.matchSize('both')} />
            </div>
          </PanelSection>
        </>
      ) : null}
      <PanelSection title="Layer order">
        <div className="studio-bar-pop__row">
          <TBtn label="Bring forward" local="forward" onClick={() => act.reorder('forward')} />
          <TBtn label="Send backward" local="backward" onClick={() => act.reorder('backward')} />
          <TBtn
            label="Bring to front"
            shortcut="Mod+Shift+]"
            local="front"
            onClick={() => act.reorder('front')}
          />
          <TBtn
            label="Send to back"
            shortcut="Mod+Shift+["
            local="back"
            onClick={() => act.reorder('back')}
          />
        </div>
      </PanelSection>
    </BarPopover>
  );
}

// ------------------------------------------------------------------------------------------------------- Properties
/** X, Y, width, height (in mm), rotation and opacity of one frame. The inspector shows the same fields. */
export function FrameGeometry({ f }: { f: Frame }) {
  const zine = useDoc((s) => s.zine)!;
  const size = finishedSize(zine);
  const locked = f.locked;
  const mm = boxToMm(f.box, size);
  const setBox = (patch: Partial<{ x: number; y: number; w: number; h: number }>) => {
    if (f.locked) return;
    act.setBoxes(
      new Map([[f.id, boxFromMm({ ...boxToMm(f.box, size), ...patch }, size)]]),
      'Position and size',
      `box:${f.id}`,
    );
  };
  return (
    <>
      <div className="studio-grid2">
        <NumField disabled={locked} label="X" value={mm.x} onCommit={(v) => setBox({ x: v })} />
        <NumField disabled={locked} label="Y" value={mm.y} onCommit={(v) => setBox({ y: v })} />
        <NumField
          disabled={locked}
          label="W"
          value={mm.w}
          min={0.03 * size.w}
          onCommit={(v) => setBox({ w: v })}
        />
        <NumField
          disabled={locked}
          label="H"
          value={mm.h}
          min={0.03 * size.h}
          onCommit={(v) => setBox({ h: v })}
        />
        <NumField
          disabled={locked}
          label="Rotate"
          unit="degrees"
          step={1}
          value={f.rotation}
          normalize={wrapDegrees}
          onCommit={(v) => act.update({ rotation: v } as Partial<Frame>, 'Rotate', 'rot')}
        />
      </div>
      <Slider
        label="Opacity"
        value={Math.round(f.opacity * 100)}
        min={0}
        max={100}
        step={1}
        disabled={locked}
        onValueChange={(v) =>
          act.update({ opacity: v / 100 } as Partial<Frame>, 'Opacity', 'opacity')
        }
        formatValue={(v) => `${v}%`}
      />
    </>
  );
}

/** The auto-fit frame's largest size, in points. */
function LargestSize({ f }: { f: TextLike }) {
  const zine = useDoc((s) => s.zine)!;
  const pageW = finishedSize(zine).w;
  return (
    <Slider
      label="Largest size"
      value={Math.round(uToPt(f.max_size ?? f.size, pageW) * 2) / 2}
      min={6}
      max={96}
      step={0.5}
      onValueChange={(v) =>
        act.update(
          { max_size: ptToU(v, pageW), size: ptToU(v, pageW) } as Partial<Frame>,
          'Largest size',
          'maxsize',
        )
      }
      formatValue={(v) => `${v} pt`}
    />
  );
}

/** Everything about the frame as an object that you rarely need while writing. */
export function PropertiesPanelButton({ f }: { f: Frame }) {
  const text = isTextLike(f) ? f : null;
  return (
    <BarPopover label="Properties" icon="sliders" testId="panel-properties" align="end">
      <PanelSection title="Position and size">
        <FrameGeometry f={f} />
      </PanelSection>
      {text ? (
        <PanelSection title="Text box">
          <Segmented
            label="Text fit"
            size="sm"
            value={text.fit}
            onValueChange={(v) => act.update({ fit: v } as Partial<Frame>, 'Text fit')}
            options={[
              { value: 'auto', label: 'Auto' },
              { value: 'fixed', label: 'Fixed' },
            ]}
          />
          {text.fit === 'auto' ? <LargestSize f={text} /> : null}
          <Segmented
            label="Vertical alignment"
            size="sm"
            value={text.valign}
            onValueChange={(v) => act.update({ valign: v } as Partial<Frame>, 'Vertical alignment')}
            options={[
              { value: 'top', label: 'Top' },
              { value: 'middle', label: 'Middle' },
              { value: 'bottom', label: 'Bottom' },
            ]}
          />
          <Segmented
            label="Columns"
            size="sm"
            value={String(text.columns) as '1' | '2'}
            onValueChange={(v) => act.update({ columns: Number(v) } as Partial<Frame>, 'Columns')}
            options={[
              { value: '1', label: '1 col' },
              { value: '2', label: '2 cols' },
            ]}
          />
          <Slider
            label="Padding"
            value={text.padding}
            min={0}
            max={10}
            step={0.5}
            onValueChange={(v) => act.update({ padding: v } as Partial<Frame>, 'Padding', 'pad')}
          />
        </PanelSection>
      ) : null}
      {text || f.type === 'image' ? (
        <Slider
          label="Corner radius"
          value={(f as TextLike | ImageFrame).radius}
          min={0}
          max={50}
          step={1}
          onValueChange={(v) => act.update({ radius: v } as Partial<Frame>, 'Corners', 'radius')}
          formatValue={(v) => `${v}%`}
        />
      ) : null}
      {f.type === 'image' || f.type === 'shape' ? (
        <Slider
          label={f.type === 'image' ? 'Outline width' : 'Stroke width'}
          value={(f as ImageFrame | ShapeFrame).stroke_w}
          min={0}
          max={20}
          step={0.5}
          onValueChange={(v) => act.update({ stroke_w: v } as Partial<Frame>, 'Stroke width', 'sw')}
        />
      ) : null}
      <Switch label="Locked" checked={f.locked} onCheckedChange={(v) => act.lock(v, [f.id])} />
      <div className="studio-bar-pop__row">
        <Button size="sm" variant="ghost" onClick={copySelectionStyle}>
          Copy style
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabledReason={hasCopiedStyle() ? undefined : 'Copy a style first.'}
          onClick={pasteSelectionStyle}
        >
          Paste style
        </Button>
        <Button size="sm" variant="ghost" shortcut="Mod+D" onClick={() => act.duplicate()}>
          Duplicate
        </Button>
      </div>
      {f.type === 'text' ? (
        <p className="studio-hint">Double-click the frame or press Enter to place the caret.</p>
      ) : null}
    </BarPopover>
  );
}
