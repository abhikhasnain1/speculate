import { IconButton } from '../../../ui';
import { posPlural } from '../api';
import type { LastCycle } from '../session/useComposeSession';

export interface CandidateStripProps {
  word: string;
  pos: string | null;
  /** All forms the group offers for this part of speech, excluding the original word's own form. */
  forms: readonly string[];
  /** The last cycle of this very word, when there is one. */
  cycle: LastCycle | null;
  onStep: (dir: 1 | -1) => void;
  /** Steering is on: the server orders the cycle, so the neighbours read from the lexicon would be the wrong words. */
  steered?: boolean;
  /** The swap is still being worked out (the first steered one can take seconds): the count reads "Loading…" like the list. */
  busy?: boolean;
}

/** The candidates part of the word panel: previous, current and next candidate, and where it is in the list. */
export function CandidateStrip({
  word,
  pos,
  forms,
  cycle,
  onStep,
  steered,
  busy,
}: CandidateStripProps) {
  // The server's answer is the truth when this very word was just cycled: its count is N, its position is n, its form
  // is what is on the page. Otherwise a swapped word is found in the lexicon's list by the form it shows. The neighbours
  // are read from that list around the form, so they agree with the position whatever the list's order.
  const cand = cycle?.candidate && cycle.candidate.position >= 0 ? cycle.candidate : null;
  const form = cand ? cand.form : word;
  const m = forms.length;
  const at = forms.indexOf(form);
  const shown = cand ? cand.position : at;
  const n = cand ? Math.max(cand.count, 1) : m;
  const prev = !steered && at >= 0 && m > 1 ? forms[(at - 1 + m) % m] : null;
  const next = !steered && at >= 0 && m > 1 ? forms[(at + 1) % m] : null;
  const noun = posPlural(pos ?? 'X', n);
  return (
    <div className="cmp-strip" role="group" aria-label="Candidates for this word">
      <IconButton
        icon="chevron-left"
        size="sm"
        label="Previous candidate"
        shortcut="Shift+Enter"
        onClick={() => onStep(-1)}
        disabledReason={n === 0 ? 'This group has no candidates for this word' : undefined}
      />
      <span className="cmp-strip__cands">
        {prev ? <span className="cmp-strip__side">{prev}</span> : null}
        <strong className="cmp-strip__cur">{form}</strong>
        {next ? <span className="cmp-strip__side">{next}</span> : null}
      </span>
      <IconButton
        icon="chevron-right"
        size="sm"
        label="Next candidate"
        shortcut="Enter"
        onClick={() => onStep(1)}
        disabledReason={n === 0 ? 'This group has no candidates for this word' : undefined}
      />
      <span className="cmp-strip__count" aria-busy={busy || undefined}>
        {busy
          ? 'Loading…'
          : n === 0
            ? 'No candidates'
            : shown >= 0
              ? `${shown + 1} of ${n} ${noun}`
              : `${n} ${noun} available`}
      </span>
    </div>
  );
}
