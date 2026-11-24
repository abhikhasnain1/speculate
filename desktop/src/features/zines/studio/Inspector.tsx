// The right-hand inspector: position and size in millimetres, rotation, opacity, lock, z order, and the page background.
import { InlineEdit, Popover } from '../../../ui';
import type { Frame } from '../model';
import { cssColour } from '../riso';
import { useCatalogue } from '../api';
import { finishedSize, mmLabel } from '../model';
import { FrameGeometry } from './FramePanels';
import { NumField, wrapDegrees } from './NumField';
import { selectedFrames, useDoc } from '../store';
import { act } from './actions';
import { ColourPanel } from './ColourControl';
import { TBtn } from './ui';
import { VersionNote } from './VersionNote';
import { ContextLinkNote } from './ContextControls';

export { wrapDegrees } from './NumField';

/** Rotate for a selection of several frames: they turn together about the middle of the group, so the field is an angle for the group. */
function GroupRotate({ frames }: { frames: readonly Frame[] }) {
  // Frames that already share an angle show it; otherwise the group starts at 0 and the number is how far to turn it.
  const shared = frames.every((f) => f.rotation === frames[0]!.rotation) ? frames[0]!.rotation : 0;
  return (
    <div className="studio-grid2">
      <NumField
        disabled={frames.some((f) => f.locked)}
        label="Rotate"
        unit="degrees"
        step={1}
        value={shared}
        normalize={wrapDegrees}
        onCommit={(v) => act.rotateSelection(v - shared)}
      />
    </div>
  );
}

export function Inspector({ onRename }: { onRename: (t: string) => void | Promise<void> }) {
  const zine = useDoc((s) => s.zine)!;
  const pages = useDoc((s) => s.pages);
  const pageIndex = useDoc((s) => s.pageIndex);
  const selection = useDoc((s) => s.selection);
  const frames = selectedFrames({ pages, pageIndex, selection });
  const page = pages[pageIndex];
  const cat = useCatalogue();
  const size = finishedSize(zine);
  const single: Frame | undefined = frames.length === 1 ? frames[0] : undefined;
  const locked = !!single?.locked;
  if (!page) return null;
  return (
    <div className="studio-inspector" data-testid="inspector">
      <section aria-label="Zine">
        <h2 className="studio-h">Zine</h2>
        <InlineEdit value={zine.title} label="Zine title" onCommit={onRename} />
      </section>
      {single ? (
        <section aria-label="Selected frame">
          <h2 className="studio-h">{single.name || single.type}</h2>
          <FrameGeometry f={single} />
          <div className="studio-row">
            <TBtn
              label={single.locked ? 'Unlock' : 'Lock'}
              local={single.locked ? 'unlock' : 'lock'}
              pressed={single.locked}
              onClick={() => act.lock(!single.locked)}
            />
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
          {single.type === 'composition' || single.type === 'context' ? (
            <VersionNote frame={single} />
          ) : null}
          <ContextLinkNote frame={single} />
          {locked ? (
            <p className="studio-hint" data-testid="locked-hint">
              Locked: unlock this frame to move, resize or change it.
            </p>
          ) : null}
          <p className="studio-hint">
            Layer {single.z + 1} of {page.frames.length}
            {single.group ? ' · grouped' : ''}
          </p>
        </section>
      ) : frames.length > 1 ? (
        <section aria-label="Selection">
          <h2 className="studio-h">{frames.length} frames selected</h2>
          <GroupRotate frames={frames} />
          <div className="studio-row">
            <TBtn label="Group" shortcut="Mod+G" local="group" onClick={() => act.group()} />
            <TBtn
              label="Ungroup"
              shortcut="Mod+Shift+G"
              local="ungroup"
              onClick={() => act.ungroup()}
            />
            <TBtn label="Lock" local="lock" onClick={() => act.lock(true)} />
          </div>
        </section>
      ) : null}
      <section aria-label="Page">
        <h2 className="studio-h">Page {pageIndex + 1}</h2>
        <Popover
          label="Page background"
          trigger={
            <button type="button" className="studio-bgbtn">
              <span
                className="studio-bgbtn__sw"
                style={{
                  background: page.background.color
                    ? cssColour(page.background.color, {
                        riso: zine.riso.enabled,
                        paper: zine.riso.paper,
                        cat,
                      })
                    : undefined,
                }}
              />
              {page.background.color ? 'Page background' : 'No page background'}
            </button>
          }
        >
          <div className="studio-pop" data-no-select="">
            <ColourPanel
              label="Page background"
              value={page.background.color}
              onChange={(c) => act.setBackground({ color: c })}
              allowNone
            />
          </div>
        </Popover>
        <p className="studio-hint">
          Page {mmLabel(size.w)} × {mmLabel(size.h)} mm ·{' '}
          {page.guides.x.length + page.guides.y.length} guides
        </p>
        {page.guides.x.length + page.guides.y.length > 0 ? (
          <button
            type="button"
            className="studio-link"
            onClick={() => {
              act.setGuides('x', []);
              act.setGuides('y', []);
            }}
          >
            Clear guides
          </button>
        ) : null}
      </section>
    </div>
  );
}
