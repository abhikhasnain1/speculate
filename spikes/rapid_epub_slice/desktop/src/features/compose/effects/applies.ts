// Which effect controls do anything for which style. One table, read by the Effects panel (a control that would change
// nothing is disabled and says why, never hidden) and by the guard test (tests/unit/compose/effects-guard.test.tsx): a
// field the table says applies must change the drawn output, and one it refuses must be disabled in the panel.
import { FILL_STYLES, MARK_STYLES } from './types';
import type { MarkEffect, MarkStyle, PassageEffect, PassageStyle } from './types';

/** Why a control does nothing for the chosen style, or null when it applies. */
export type Reason = string | null;

const NOT_FILLED = 'Only a filled highlight (block, rounded, riso, ink bleed) has this.';

/** The reason a mark field does nothing for `style`, or null. Fields not named here always apply. */
export function markReason(style: MarkStyle, field: keyof MarkEffect): Reason {
  const info = MARK_STYLES.find((s) => s.id === style);
  const filled = FILL_STYLES.includes(style);
  switch (field) {
    case 'intensity':
      return style === 'strike_ghost'
        ? 'The struck ghost has its own opacity: use Ghost opacity.'
        : null;
    case 'thickness':
      return info?.params.includes('thickness') ? null : 'This style has no line to thicken.';
    case 'offset':
      return info?.params.includes('offset') ? null : 'This style has no underline to move.';
    case 'radius':
      return style === 'rounded' ? null : 'Only the rounded block has corners to round.';
    case 'ghostOpacity':
      return style === 'strike_ghost' ? null : 'Only the struck ghost has a ghost word to fade.';
    case 'citations':
      return info?.params.includes('citations')
        ? null
        : 'Only the superscript and subscript citations have numbers to place.';
    case 'misAngle':
      return filled ? null : 'Only a filled highlight has an ink layer to turn.';
    case 'grain':
    case 'roughness':
    case 'overprint':
      return filled ? null : NOT_FILLED;
    default:
      return null;
  }
}

/** The reason a passage field does nothing for `theme`, or null. */
export function passageReason(theme: PassageStyle, field: keyof PassageEffect): Reason {
  switch (field) {
    case 'thickness':
      return theme === 'outline' ? null : 'Only the outline theme has a line to thicken.';
    case 'trail':
      return theme === 'trail' ? null : 'Only the trail theme keeps earlier words.';
    case 'misAngle':
    case 'grain':
    case 'roughness':
    case 'overprint':
      return theme === 'outline'
        ? 'The outline is a line, not a filled shape: it has no ink layer.'
        : null;
    default:
      return null;
  }
}
