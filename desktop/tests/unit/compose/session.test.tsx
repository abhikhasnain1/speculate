import { act, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { useApi } from '../../../src/api/provider';
import { unwrap } from '../../../src/api/client';
import { useComposeSession } from '../../../src/features/compose/session/useComposeSession';
import type { ComposeSession } from '../../../src/features/compose/session/useComposeSession';
import { names, setup } from '../library/harness';

let restore: () => void = () => undefined;
afterEach(() => restore());

interface Ids {
  textId: string;
  groupId: string;
}

/** Opens the seeded text on its Original, bound to nothing yet, with the rain group chosen. */
function open() {
  const box: { s: ComposeSession | null } = { s: null };
  function Session({ ids }: { ids: Ids }) {
    box.s = useComposeSession({
      textId: ids.textId,
      variantParam: 'original',
      groupParam: ids.groupId,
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
        setIds({
          textId: texts.find((t) => t.title.startsWith('Salt'))!.id,
          groupId: groups.find((g) => /rain/i.test(g.name))!.id,
        });
      })();
    }, [api]);
    return ids ? <Session ids={ids} /> : null;
  }
  const ctx = setup(<Probe />);
  restore = ctx.restore;
  return { ...ctx, box };
}

const variantCreates = (engine: Parameters<typeof names>[0]) =>
  names(engine, 'POST', /^\/v2\/texts\/[^/]+\/variants$/);

describe('the Original becoming a variant', () => {
  it('creates one variant for a burst of clicks and writes into it', async () => {
    const { box, engine } = open();
    await waitFor(() => expect(box.s?.variantId).toBeNull());
    await waitFor(() => expect(box.s?.tokens.length).toBeGreaterThan(0));
    const words = box.s!.tokens.filter((t) => t.is_word);
    const before = variantCreates(engine).length;
    await act(async () => {
      box.s!.cycle(words[1]!, 1);
      box.s!.cycle(words[3]!, 1);
      box.s!.cycle(words[5]!, 1);
    });
    await waitFor(() => expect(box.s?.busy).toBe(false));
    expect(variantCreates(engine).length - before).toBe(1);
    const madeId = box.s!.variantId;
    expect(madeId).toBeTruthy();
    const edits = names(engine, 'POST', /^\/v2\/variants\/[^/]+\/(cycle|edit)$/);
    expect(new Set(edits.map((r) => r.path.split('/')[3]))).toEqual(new Set([madeId]));
  });

  it('shares the new variant between a text edit and a swap', async () => {
    const { box, engine } = open();
    await waitFor(() => expect(box.s?.tokens.length).toBeGreaterThan(0));
    const word = box.s!.tokens.filter((t) => t.is_word)[2]!;
    const before = variantCreates(engine).length;
    await act(async () => {
      void box.s!.editText({ char_start: 0, char_end: 0, replacement: 'x' });
      box.s!.cycle(word, 1);
    });
    await waitFor(() => expect(box.s?.busy).toBe(false));
    await waitFor(() => expect(box.s?.variantId).toBeTruthy());
    expect(variantCreates(engine).length - before).toBe(1);
  });

  it('keeps the editor document key when the Original is promoted', async () => {
    const { box } = open();
    await waitFor(() => expect(box.s?.tokens.length).toBeGreaterThan(0));
    const before = box.s!.docId;
    expect(before).toBeTruthy();
    const word = box.s!.tokens.filter((t) => t.is_word)[2]!;
    await act(async () => box.s!.cycle(word, 1));
    await waitFor(() => expect(box.s?.variantId).toBeTruthy());
    expect(box.s!.docId).toBe(before);
    const madeId = box.s!.variantId;
    // Choosing another document is a different document.
    await act(async () => box.s!.selectVariant(null));
    expect(box.s!.docId).toBe(before);
    await act(async () => box.s!.selectVariant(madeId!));
    expect(box.s!.docId).not.toBe(before);
  });
});

describe('a swap that also fixes the article before the word', () => {
  it('keeps the tokens in step with the text it returns', async () => {
    const text = 'There was an orchard here, an old one.';
    const box: { s: ComposeSession | null } = { s: null };
    function Session({ ids }: { ids: Ids }) {
      box.s = useComposeSession({
        textId: ids.textId,
        variantParam: 'original',
        groupParam: ids.groupId,
      });
      return null;
    }
    function Probe() {
      const api = useApi();
      const [ids, setIds] = useState<Ids | null>(null);
      useEffect(() => {
        void (async () => {
          const made = unwrap(await api.createText({ title: 'Orchard', text })).text;
          const groups = unwrap(await api.listGroups()).groups;
          setIds({ textId: made.id, groupId: groups.find((g) => /rain/i.test(g.name))!.id });
        })();
      }, [api]);
      return ids ? <Session ids={ids} /> : null;
    }
    const ctx = setup(<Probe />);
    restore = ctx.restore;
    await waitFor(() => expect(box.s?.tokens.length).toBeGreaterThan(0));
    const sawArticles = new Set<string>();
    for (let i = 0; i < 8; i++) {
      // the word after the first article, wherever it stands now (the article may shrink or grow)
      const tokens = box.s!.tokens;
      const article = tokens.findIndex((t) => /^(a|an)$/i.test(t.text));
      const word = tokens.slice(article + 1).find((t) => t.is_word)!;
      sawArticles.add(tokens[article]!.text.toLowerCase());
      await act(async () => box.s!.cycle(word, 1));
      await waitFor(() => expect(box.s?.busy).toBe(false));
      const joined = box.s!.tokens.map((t) => t.text).join('');
      const v = box.s!.variant;
      expect(joined).toBe(v?.current_text);
      expect(
        box.s!.tokens.every((t, k, all) => k === 0 || t.char_start === all[k - 1]!.char_end),
      ).toBe(true);
    }
    // the article really changed on the way: the cycle visited words that take "a" and words that take "an"
    expect(sawArticles.size).toBeGreaterThan(1);
  });
});
