import { EFFECTS_DRAWER_W } from './sheetWidths';
import { Sheet } from '../../../ui';
import { EffectsEditor } from './EffectsEditor';
import type { EffectsEditorProps } from './EffectsEditor';

export interface EffectsDrawerProps extends EffectsEditorProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Ctrl+E. The shared effects editor in a side sheet. */
export function EffectsDrawer({ open, onOpenChange, ...editor }: EffectsDrawerProps) {
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="Effects"
      description="How changed words, their source passages and the text around them look. Stored with this variant, and available in Zines."
      modal={false}
      width={EFFECTS_DRAWER_W}
      className="cmp-fx"
    >
      <EffectsEditor {...editor} />
    </Sheet>
  );
}
