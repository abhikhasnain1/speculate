// Wave 4, package D (item 11): the group chosen in Compose is remembered when you leave before the first swap.
import { act, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useApi } from '../../../src/api/provider';
import { unwrap } from '../../../src/api/client';
import {
  forgetChosenGroups,
  useComposeSession,
} from '../../../src/features/compose/session/useComposeSession';
import type { ComposeSession } from '../../../src/features/compose/session/useComposeSession';
import { setup } from '../library/harness';

let restore: () => void = () => undefined;
beforeEach(() => forgetChosenGroups());
afterEach(() => restore());

interface Box {
  s: ComposeSession | null;
  screen: (state: 'pick' | 'plain' | 'away') => void;
}
function Probe({ box }: { box: Box }) {
  const api = useApi();
  const [mode, setMode] = useState<'pick' | 'plain' | 'away'>('pick');
  box.screen = setMode;
  const [ids, setIds] = useState<{ textId: string; groupId: string } | null>(null);
  useEffect(() => {
    void (async () => {
      const texts = unwrap(await api.listTexts()).texts;
      const groups = unwrap(await api.listGroups()).groups;
      setIds({
        textId: texts.find((t) => t.title.startsWith('Salt'))!.id,
        groupId: groups.find((g) => /rain/i.test(g.name))!.id,
      });
    })();
  }, [api]);
  if (!ids || mode === 'away') return null;
  return <Session box={box} textId={ids.textId} groupId={ids.groupId} pick={mode === 'pick'} />;
}
function Session({
  box,
  textId,
  groupId,
  pick,
}: {
  box: Box;
  textId: string;
  groupId: string;
  pick: boolean;
}) {
  const s = useComposeSession({ textId, variantParam: 'original' });
  box.s = s;
  useEffect(() => {
    if (pick) s.chooseGroup(groupId);
  }, []);
  return null;
}

describe('Compose remembers the chosen group per text', () => {
  it('keeps it across leaving and coming back, with no swap in between', async () => {
    const box: Box = { s: null, screen: () => undefined };
    const ctx = setup(<Probe box={box} />);
    restore = ctx.restore;
    await waitFor(() => expect(box.s?.groupId).toBeTruthy());
    const chosen = box.s!.groupId;
    // Leave Compose, then open the same text again: no group in the link.
    act(() => box.screen('away'));
    box.s = null;
    act(() => box.screen('plain'));
    await waitFor(() => expect(box.s?.groupId).toBe(chosen));
    await waitFor(() => expect(box.s?.group?.id).toBe(chosen));
  });
});
