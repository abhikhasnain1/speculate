// The floating tool palette (left): Select V, Text T, Composition C, Paragraph group P, Context X, Image I, Shape R
// (long-press for variants) and Hand H.
import { useRef, useState } from 'react';
import { Popover } from '../../../ui';
import { useView } from '../store';
import type { ShapeKind, Tool } from '../store';
import { act } from './actions';
import { TBtn } from './ui';
import type { LocalIcon } from './ui';

const SHAPES: { id: ShapeKind; label: string; icon: LocalIcon }[] = [
  { id: 'rect', label: 'Rectangle', icon: 'rect' },
  { id: 'ellipse', label: 'Ellipse', icon: 'ellipse' },
  { id: 'line', label: 'Line', icon: 'line' },
];

export function ToolPalette() {
  const tool = useView((s) => s.tool);
  const shape = useView((s) => s.shape);
  const [menu, setMenu] = useState(false);
  const timer = useRef<number | null>(null);
  const pick = (t: Tool) => () => act.tool(t);
  const shapeIcon = SHAPES.find((s) => s.id === shape)!.icon;
  return (
    <div
      className="studio-tools studio-float"
      role="toolbar"
      aria-label="Tools"
      aria-orientation="vertical"
      data-testid="tool-palette"
      data-no-select=""
    >
      <TBtn
        label="Select"
        shortcut="V"
        local="select"
        pressed={tool === 'select'}
        onClick={pick('select')}
      />
      <TBtn
        label="Text"
        shortcut="T"
        icon="text-add"
        pressed={tool === 'text'}
        onClick={pick('text')}
      />
      <TBtn
        label="Composition"
        shortcut="C"
        local="composition"
        pressed={tool === 'composition'}
        onClick={pick('composition')}
      />
      <TBtn
        label="Paragraph group"
        shortcut="P"
        local="context"
        pressed={tool === 'context'}
        onClick={pick('context')}
      />
      <TBtn
        label="Context"
        shortcut="X"
        local="ctxnum"
        pressed={tool === 'comp_context'}
        onClick={pick('comp_context')}
      />
      <TBtn
        label="Picture"
        shortcut="I"
        icon="image-add"
        pressed={tool === 'image'}
        onClick={pick('image')}
      />
      <Popover
        open={menu}
        onOpenChange={setMenu}
        side="right"
        label="Shapes"
        trigger={
          <TBtn
            label="Shape (hold for more)"
            shortcut="R"
            local={shapeIcon}
            pressed={tool === 'shape'}
            onPointerDown={() => {
              timer.current = window.setTimeout(() => setMenu(true), 380);
            }}
            onPointerUp={() => {
              if (timer.current) window.clearTimeout(timer.current);
            }}
            onClick={(e) => {
              e.preventDefault();
              if (!menu) act.tool('shape');
            }}
          />
        }
      >
        <div className="studio-shapes" data-no-select="">
          {SHAPES.map((s) => (
            <TBtn
              key={s.id}
              label={s.label}
              local={s.icon}
              pressed={shape === s.id}
              onClick={() => {
                useView.getState().set({ shape: s.id });
                act.tool('shape');
                setMenu(false);
              }}
            />
          ))}
        </div>
      </Popover>
      <TBtn
        label="Hand"
        shortcut="H"
        local="hand"
        pressed={tool === 'hand'}
        onClick={pick('hand')}
      />
    </div>
  );
}
