import { act, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { useApi } from '../../../src/api/provider';
import { unwrap } from '../../../src/api/client';
import { useComposeSession } from '../../../src/features/compose/session/useComposeSession';
import type { ComposeSession } from '../../../src/features/compose/session/useComposeSession';
import { setup } from '../library/harness';

let restore: () => void = () => undefined;
afterEach(() => restore());

interface Ids {
  textId: string;
  groupId: string;
  variantId: string;
}
interface Params {
  textId?: string;
  variantParam?: string | null;
  groupParam?: string | null;
}

/** The seeded "Salt" text with its rain group and its "Rain pass" variant. `box.set` changes the route's query. */
function open(initial: (ids: Ids) => Params) {
  const box: { s: ComposeSession | null; set: ((p: Params) => void) | null; ids: Ids | null } = {
    s: null,
    set: null,
    ids: null,
  };
  function Session({ ids }: { ids: Ids }) {
    const [params, setParams] = useState<Params>(() => initial(ids));
    box.set = (p) => setParams((cur) => ({ ...cur, ...p }));
    box.s = useComposeSession({
      textId: params.textId ?? ids.textId,
      variantParam: params.variantParam,
      groupParam: params.groupParam,
    });
    return null;
  }
  function Probe() {
    const api = useApi();
    const [ids, setIds] = useState<Ids | null>(null);
    useEffect(() => {
      void (async () => {
        const texts = unwrap(await api.listTexts()).texts;
        const groups = unwrap(await api.listGroups()).groups;
        const textId = texts.find((t) => t.title.startsWith('Salt'))!.id;
        const detail = unwrap(await api.getText(textId)).text;
        const found = {
          textId,
          groupId: groups.find((g) => /rain/i.test(g.name))!.id,
          variantId: detail.variants.find((v) => v.name === 'Rain pass')!.id,
        };
        box.ids = found;
        setIds(found);
      })();
    }, [api]);
    return ids ? <Session ids={ids} /> : null;
  }
  const ctx = setup(<Probe />);
  restore = ctx.restore;
  return { ...ctx, box };
}

describe('?variant= and ?group= on the same text', () => {
  it('follows a new ?variant= after the first one was applied', async () => {
    const { box } = open((ids) => ({ variantParam: ids.variantId }));
    await waitFor(() => expect(box.s?.variantId).toBe(box.ids!.variantId));
    act(() => box.set!({ variantParam: 'original' }));
    await waitFor(() => expect(box.s?.variantId).toBeNull());
    act(() => box.set!({ variantParam: box.ids!.variantId }));
    await waitFor(() => expect(box.s?.variantId).toBe(box.ids!.variantId));
  });

  it('follows a new ?group= on an unbound variant', async () => {
    const { box } = open(() => ({ variantParam: 'original', groupParam: null }));
    await waitFor(() => expect(box.s?.variantId).toBeNull());
    expect(box.s!.groupId).toBeNull();
    act(() => box.set!({ groupParam: box.ids!.groupId }));
    await waitFor(() => expect(box.s?.groupId).toBe(box.ids!.groupId));
  });
});

describe('a new variant', () => {
  it('carries the group that was chosen', async () => {
    const { box, engine } = open((ids) => ({ variantParam: 'original', groupParam: ids.groupId }));
    await waitFor(() => expect(box.s?.tokens.length).toBeGreaterThan(0));
    await act(async () => {
      await box.s!.newVariant();
    });
    const creates = (engine.requests as { method: string; path: string; body?: unknown }[]).filter(
      (r) => r.method === 'POST' && /^\/v2\/texts\/[^/]+\/variants$/.test(r.path),
    );
    expect((creates.at(-1)?.body as { group_id?: string }).group_id).toBe(box.ids!.groupId);
  });
});

describe('the swap queue', () => {
  it('says so when more than twelve swaps are waiting, instead of dropping the click', async () => {
    const { box, container } = open((ids) => ({
      variantParam: 'original',
      groupParam: ids.groupId,
    }));
    await waitFor(() => expect(box.s?.tokens.length).toBeGreaterThan(0));
    const words = box.s!.tokens.filter((t) => t.is_word);
    await act(async () => {
      for (let i = 0; i < 14; i++) box.s!.cycle(words[i % words.length]!, 1);
    });
    await waitFor(() =>
      expect(document.body.textContent).toContain('Still swapping earlier words'),
    );
    await waitFor(() => expect(box.s?.busy).toBe(false));
    expect(container).toBeTruthy();
  });
});

describe('reverting the whole text', () => {
  it('undoes exactly that revert by its change id, and refuses once something else came after it', async () => {
    const { box } = open((ids) => ({ variantParam: ids.variantId, groupParam: ids.groupId }));
    await waitFor(() => expect(box.s?.tokens.length).toBeGreaterThan(0));
    // Swap a few words, so that there is something to revert.
    const words = box.s!.tokens.filter((t) => t.is_word);
    for (const w of words.slice(0, 6)) {
      await act(async () => box.s!.cycle(w, 1));
      await waitFor(() => expect(box.s?.busy).toBe(false));
    }
    await waitFor(() => expect(box.s?.variant?.can_undo).toBe(true));
    const before = box.s!.fullText;
    let change: { id: string } | null = null;
    await act(async () => {
      change = await box.s!.revertWhole();
    });
    expect(change).not.toBeNull();
    const reverted = box.s!.fullText;
    expect(reverted).not.toBe(before);
    // Something else happens after the revert: the old toast's Undo must not undo that instead.
    await act(async () => {
      await box.s!.editText({ char_start: 0, char_end: 0, replacement: 'zz' });
    });
    const withEdit = box.s!.fullText;
    let ok = true;
    await act(async () => {
      ok = await box.s!.undoChange(change!.id);
    });
    expect(ok).toBe(false);
    expect(box.s!.fullText).toBe(withEdit);
    // Without the later edit it undoes the revert itself.
    await act(async () => {
      await box.s!.undo(); // the edit
    });
    await act(async () => {
      ok = await box.s!.undoChange(change!.id);
    });
    expect(ok).toBe(true);
    expect(box.s!.fullText).toBe(before);
  });
});

describe('a text that no longer exists', () => {
  it('reports the 404 as an error the screen can act on', async () => {
    const { box } = open(() => ({ textId: 'txt_gone', variantParam: null }));
    await waitFor(() => expect(box.s?.textError).toBeTruthy());
    expect((box.s!.textError as { status?: number }).status).toBe(404);
  });
});
