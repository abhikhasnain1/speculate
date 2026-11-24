import { POS_LABEL } from '../api';
import { patternLabel } from '../lib/language';

export interface StructureStatusProps {
  /** The selection's words: null while the question is not asked (too long, or the selection is empty). */
  pattern: readonly { pos: string }[] | null;
  /** Passages that match, of those checked. */
  matches: number;
  checked: number;
  loading: boolean;
  needsGroup: boolean;
  tooLong: boolean;
}

/**
 * One quiet line at the top of the passages panel: the part-of-speech pattern of what was dragged over, and in how many
 * passages the closest match is lit. It changes no text and goes with the selection.
 */
export function StructureStatus({
  pattern,
  matches,
  checked,
  loading,
  needsGroup,
  tooLong,
}: StructureStatusProps) {
  let text: string;
  if (tooLong) text = 'Select fewer words to find their pattern in the passages.';
  else if (!pattern) text = '';
  else if (needsGroup)
    text = `${patternLabel(pattern, POS_LABEL)}. Choose a paragraph group to find it in its passages.`;
  else if (loading) text = `${patternLabel(pattern, POS_LABEL)}. Looking in the passages…`;
  else
    text = `${patternLabel(pattern, POS_LABEL)}. ${
      matches === 0
        ? 'No passage has a close match.'
        : `Closest match lit in ${matches} of ${checked} passages.`
    }`;
  if (!text) return null;
  return (
    <p className="cmp-struct" data-testid="compose-structure" role="status" aria-live="polite">
      <span className="cmp-struct__cap">Structure</span> {text}
    </p>
  );
}
