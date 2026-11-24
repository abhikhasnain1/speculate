import { Segmented } from '../../../ui';
import type { LayoutChoice, LayoutMode } from '../layoutStore';

export const LAYOUT_HELP =
  '"Similar together" (UMAP) places each passage near the passages most like it, so themes form islands. "Broad spread" (PCA) lays passages out along the main directions of difference. Switching only moves the dots; your results and selection stay.';

/** What each arrangement is called, the method behind it (named quietly, so readers can learn it) and what it does. */
export const LAYOUT_NAMES: Record<LayoutMode, { label: string; method: string; help: string }> = {
  similar: {
    label: 'Similar together',
    method: 'UMAP',
    help: 'Similar together (UMAP): passages most like each other sit near each other, so themes form islands.',
  },
  spread: {
    label: 'Broad spread',
    method: 'PCA',
    help: 'Broad spread (PCA): passages are laid out along the main directions of difference.',
  },
};

/**
 * The 3D map's arrangement switch. What the engine is doing while it computes an arrangement is told by the status card in
 * the corner of the map (MapJobCard); the map keeps showing the broad spread and swaps over by itself.
 */
export function LayoutSwitch({
  choice,
  compact = false,
  showMethod = false,
  selectedOnly = false,
}: {
  choice: LayoutChoice;
  /** Two icons instead of two phrases (the names stay as tooltips and accessible names). */
  compact?: boolean;
  /** Names the method behind the chosen arrangement (UMAP or PCA) in small type after the switch. */
  showMethod?: boolean;
  /** Between the two: only the chosen arrangement shows its words, the other is an icon (its name is its tooltip). */
  selectedOnly?: boolean;
}) {
  return (
    <div className="sp-obs-layout" data-testid="layout-switch" title={LAYOUT_HELP}>
      <Segmented<LayoutMode>
        label="Map arrangement"
        size="sm"
        value={choice.mode}
        onValueChange={choice.setMode}
        options={(['similar', 'spread'] as const).map((mode) => {
          const n = LAYOUT_NAMES[mode];
          const iconOnly = compact || (selectedOnly && choice.mode !== mode);
          return {
            value: mode,
            label: iconOnly ? `${n.label} (${n.method})` : n.label,
            title: n.help,
            icon: iconOnly
              ? mode === 'similar'
                ? ('merge' as const)
                : ('grid' as const)
              : undefined,
            iconOnly,
          };
        })}
      />
      {showMethod && !compact ? (
        <span className="sp-obs-layout__method t-meta" data-testid="layout-method">
          {LAYOUT_NAMES[choice.mode].method}
        </span>
      ) : null}
    </div>
  );
}
