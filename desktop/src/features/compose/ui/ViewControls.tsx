import { useEffect, useState } from 'react';
import { Button, IconButton, Select } from '../../../ui';
import { PAPERS, DEFAULT_PAPER_LABEL, dimensions } from '../lib/paper';
import type { Orientation, PaperId, PaperSetting } from '../lib/paper';
import { ZOOM_MAX, ZOOM_MIN, formatZoom, parseZoomInput } from '../lib/zoom';

export interface ViewControlsProps {
  zoom: number;
  onZoom: (zoom: number) => void;
  onStep: (dir: 1 | -1) => void;
  onFit: () => void;
  /** The paper stored on the composition, or null (the free-width sheet older compositions keep). */
  paper: PaperSetting | null;
  onPaper: (paper: PaperSetting | null) => void;
  /** A paper change is being saved. */
  saving?: boolean;
  /** Narrow window: Fit width is an icon. */
  compact?: boolean;
}

const FREE = '__free';

/** Paper size and zoom, along the bottom of the sheet. */
export function ViewControls({
  zoom,
  onZoom,
  onStep,
  onFit,
  paper,
  onPaper,
  saving,
  compact,
}: ViewControlsProps) {
  const [typed, setTyped] = useState<string | null>(null);
  useEffect(() => setTyped(null), [zoom]);
  const orientation: Orientation = paper?.orientation ?? 'portrait';
  const commit = () => {
    if (typed === null) return;
    const z = parseZoomInput(typed);
    setTyped(null);
    if (z !== null) onZoom(z);
  };
  const options = [
    { value: FREE, label: DEFAULT_PAPER_LABEL },
    ...PAPERS.map((p) => ({
      value: p.id,
      label: `${p.label} · ${dimensions(p.id, orientation)}`,
    })),
  ];
  return (
    <div className="cmp-view" role="group" aria-label="Paper and zoom" data-testid="compose-view">
      <Select
        label="Paper size"
        size="sm"
        className="cmp-view__paper"
        value={paper?.size ?? FREE}
        options={options}
        disabled={saving}
        onValueChange={(v) => onPaper(v === FREE ? null : { size: v as PaperId, orientation })}
      />
      <IconButton
        icon="file"
        size="sm"
        label={
          orientation === 'landscape'
            ? 'Landscape (switch to portrait)'
            : 'Portrait (switch to landscape)'
        }
        pressed={orientation === 'landscape'}
        disabledReason={paper ? undefined : 'Choose a paper size first'}
        onClick={() =>
          paper &&
          onPaper({ ...paper, orientation: orientation === 'landscape' ? 'portrait' : 'landscape' })
        }
        className="cmp-view__orient"
        data-orientation={orientation}
      />
      <span className="cmp-view__sep" aria-hidden="true" />
      <IconButton
        icon="minus"
        size="sm"
        label="Zoom out"
        shortcut="Mod+-"
        disabledReason={zoom <= ZOOM_MIN + 0.0005 ? 'This is the smallest zoom (25%)' : undefined}
        onClick={() => onStep(-1)}
      />
      <input
        className="cmp-view__zoom"
        aria-label="Zoom percentage"
        inputMode="numeric"
        spellCheck={false}
        value={typed ?? formatZoom(zoom)}
        size={5}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setTyped(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            commit();
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            setTyped(null);
            e.currentTarget.blur();
          }
        }}
      />
      <IconButton
        icon="plus"
        size="sm"
        label="Zoom in"
        shortcut="Mod+="
        disabledReason={zoom >= ZOOM_MAX - 0.0005 ? 'This is the largest zoom (800%)' : undefined}
        onClick={() => onStep(1)}
      />
      {compact ? (
        <IconButton icon="focus" size="sm" label="Fit width" shortcut="Mod+0" onClick={onFit} />
      ) : (
        <Button size="sm" variant="ghost" shortcut="Mod+0" onClick={onFit}>
          Fit width
        </Button>
      )}
    </div>
  );
}
