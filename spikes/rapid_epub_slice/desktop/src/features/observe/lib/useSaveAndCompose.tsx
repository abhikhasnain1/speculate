import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { navigate } from '../../../app/router';
import { toast } from '../../../ui';
import { plural } from './format';
import { composeHref } from '../adapter';
import { SaveGroupDialog } from '../components/SaveGroupDialog';
import type { SaveContext } from '../components/SaveGroupDialog';

/** Which results a save belongs to: `key` tells one card of the Compare board from another, `sig` the query it ran. */
export interface SaveTarget {
  key?: string;
  sig?: string;
}

interface Saved {
  id: string;
  sig: string;
}

export interface SaveAndCompose {
  /** Open the save dialog for these results. */
  save(ctx: SaveContext, target?: SaveTarget): void;
  /**
   * Open the results in Compose. A group that was just saved from the same results is opened straight away; otherwise
   * the save dialog asks first ("Save and open Compose").
   */
  compose(ctx: SaveContext, target?: SaveTarget): void;
  /** Open a group that already exists. */
  composeGroup(groupId: string): void;
  /** Forget what was saved (the query changed under a saved group). Without a key it forgets everything. */
  forget(key?: string): void;
  /** Render this once, next to the buttons that call `save` and `compose`. */
  dialog: ReactNode;
}

/**
 * The save-as-group and open-in-Compose flow, shared by the Explorer's results bar and the Compare cards. It owns the
 * dialog, the "just saved" memory (so a second Compose click does not save the same group twice), the confirmation
 * toast and the refresh of the group lists.
 */
export function useSaveAndCompose(): SaveAndCompose {
  const qc = useQueryClient();
  const [ctx, setCtx] = useState<SaveContext | null>(null);
  const saved = useRef(new Map<string, Saved>());
  const pending = useRef({ key: '', sig: '', compose: false });

  const open = useCallback((c: SaveContext, t: SaveTarget | undefined, compose: boolean) => {
    pending.current = { key: t?.key ?? '', sig: t?.sig ?? '', compose };
    setCtx(
      compose
        ? {
            ...c,
            title: 'Save the group to compose with it',
            confirmLabel: 'Save and open Compose',
          }
        : c,
    );
  }, []);
  const save = useCallback((c: SaveContext, t?: SaveTarget) => open(c, t, false), [open]);
  const compose = useCallback(
    (c: SaveContext, t?: SaveTarget) => {
      const known = saved.current.get(t?.key ?? '');
      if (known && known.sig === (t?.sig ?? '')) return navigate(composeHref(known.id));
      open(c, t, true);
    },
    [open],
  );
  const composeGroup = useCallback((id: string) => navigate(composeHref(id)), []);
  const forget = useCallback((key?: string) => {
    if (key === undefined) saved.current.clear();
    else saved.current.delete(key);
  }, []);

  const dialog = ctx ? (
    <SaveGroupDialog
      open
      onOpenChange={(o) => {
        if (!o) setCtx(null);
      }}
      ctx={ctx}
      onSaved={(g) => {
        const p = pending.current;
        saved.current.set(p.key, { id: g.id, sig: p.sig });
        toast({
          title: `Saved \u201c${g.name}\u201d with ${plural(g.member_count, 'passage')}.`,
          tone: 'success',
        });
        void qc.invalidateQueries({ queryKey: ['groups'] });
        setCtx(null);
        if (p.compose) navigate(composeHref(g.id));
      }}
    />
  ) : null;

  return { save, compose, composeGroup, forget, dialog };
}
