import { Button, Dialog } from '../../../ui';
import { POS_CHOICES, POS_LABEL } from '../api';
import type { PosChoice } from '../api';

export interface TreatAsDialogProps {
  open: boolean;
  word: string;
  /** The part of speech now in effect. */
  current: string | null;
  automatic: string | null;
  hasOverride: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (pos: PosChoice | null) => void;
  onCloseAutoFocus?: (e: Event) => void;
}

/** "Treat as…": correct a part-of-speech mis-tag for one word, so it draws its candidates from the right list. */
export function TreatAsDialog({
  open,
  word,
  current,
  automatic,
  hasOverride,
  onOpenChange,
  onPick,
  onCloseAutoFocus,
}: TreatAsDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Treat “${word}” as…`}
      description="Only this word changes. Its candidates will come from the chosen part of speech."
      size="sm"
      onCloseAutoFocus={onCloseAutoFocus}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="secondary"
            disabledReason={hasOverride ? undefined : 'This word already has its automatic tag'}
            onClick={() => {
              onPick(null);
              onOpenChange(false);
            }}
          >
            Use the automatic tag ({POS_LABEL[automatic ?? 'X'] ?? automatic})
          </Button>
        </>
      }
    >
      <div className="cmp-pos" role="radiogroup" aria-label="Part of speech">
        {POS_CHOICES.map((p) => (
          <button
            key={p}
            type="button"
            role="radio"
            aria-checked={current === p}
            className="cmp-pos__item"
            data-autofocus={current === p ? '' : undefined}
            onClick={() => {
              onPick(p);
              onOpenChange(false);
            }}
          >
            {POS_LABEL[p]}
            <span className="cmp-pos__code">{p}</span>
          </button>
        ))}
      </div>
    </Dialog>
  );
}
