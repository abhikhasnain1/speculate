// Benchmark note: a 30,000-word text must cycle at 60 fps (a 16.7 ms frame). This measures the per-cycle client work
// (token patch, document replace, decoration rebuild) in jsdom, which has no layout, so the real frame cost is measured
// by tests/e2e/compose/perf.spec.ts in Chromium. Budgets here are deliberately a fraction of a frame.
import { Editor } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { buildDocJson, serialise } from '../../../src/features/compose/editor/doc';
import {
  buildDecorations,
  composeExtensions,
  marksKey,
} from '../../../src/features/compose/editor/extensions';
import { MARK_DEFAULTS, LIGHT_CONTEXT } from '../../../src/features/compose/effects';
import { splitLines } from '../../../src/features/compose/lib/docmap';
import { diffText } from '../../../src/features/compose/lib/textdiff';
import { tokenize } from '../../../src/features/compose/lib/tokenize';
import { patchTokens } from '../../../src/features/compose/lib/tokens';

// Hosted CI runners are about twice as slow as a desktop PC, so the budgets below get that much more room there.
const SLOWER = process.env.CI ? 2.5 : 1;

const WORDS = 30_000;
function bigText(): string {
  const w = [
    'grey',
    'harbour',
    'lantern',
    'quiet',
    'water',
    'orchard',
    'rain',
    'salt',
    'engine',
    'window',
  ];
  const paras: string[] = [];
  for (let p = 0; p < WORDS / 60; p++) {
    const line: string[] = [];
    for (let i = 0; i < 60; i++) line.push(w[(p * 7 + i * 3) % w.length]!);
    paras.push(line.join(' ') + '.');
  }
  return paras.join('\n\n');
}

describe('30,000-word performance', () => {
  const text = bigText();
  const tokens = tokenize(text);
  const mean = (fn: () => void, n: number) => {
    const t0 = performance.now();
    for (let i = 0; i < n; i++) fn();
    return (performance.now() - t0) / n;
  };

  it('has about 30,000 words', () => {
    expect(tokens.filter((t) => t.is_word).length).toBeGreaterThanOrEqual(WORDS);
  });

  it('patches tokens in place well inside a frame', () => {
    const t = tokenize(text);
    const word = t.find((x) => x.is_word && x.text === 'harbour')!;
    const ms = mean(() => {
      const cs = word.char_start;
      const len = word.char_end - cs;
      patchTokens(t, cs, cs + len, len === 7 ? 'lanterns' : 'harbour');
    }, 200);
    console.log(`patchTokens: ${ms.toFixed(3)} ms per swap over ${t.length} tokens`);
    expect(ms).toBeLessThan(4 * SLOWER);
  });

  it('splits, diffs and builds decorations for thousands of marks quickly', () => {
    const editor = new Editor({
      extensions: composeExtensions(
        () => undefined,
        () => undefined,
      ),
      content: buildDocJson(text, 0, [], 18, 'left'),
    });
    const marks = tokens
      .filter((t) => t.is_word)
      .filter((_, i) => i % 10 === 0)
      .map((t, i) => ({
        start: t.char_start,
        end: t.char_end,
        original: 'x',
        current: t.text,
        index: i,
      }));
    const breaks = splitLines(text).breaks;
    const meta = {
      marks,
      effect: MARK_DEFAULTS.riso_overprint,
      context: LIGHT_CONTEXT,
      breakLens: breaks,
      base: 0,
      focus: null,
      pending: [],
      hover: null,
    };
    const decoMs = mean(() => buildDecorations(editor.state.doc, meta), 5);
    const splitMs = mean(() => splitLines(text), 20);
    const diffMs = mean(() => diffText(text, text.replace('harbour', 'harbours')), 20);
    const serialiseMs = mean(() => serialise(editor.state.doc), 10);
    console.log(
      `${marks.length} marks: decorations ${decoMs.toFixed(2)} ms, splitLines ${splitMs.toFixed(2)} ms, diff ${diffMs.toFixed(2)} ms, serialise ${serialiseMs.toFixed(2)} ms`,
    );
    expect(decoMs).toBeLessThan(40 * SLOWER);
    expect(splitMs).toBeLessThan(8 * SLOWER);
    expect(diffMs).toBeLessThan(8 * SLOWER);
    editor.destroy();
  });

  it('one swap is a single small transaction on a 30,000-word document', () => {
    const editor = new Editor({
      extensions: composeExtensions(
        () => undefined,
        () => undefined,
      ),
      content: buildDocJson(text, 0, [], 18, 'left'),
    });
    const from = 200;
    const ms =
      mean(() => {
        const tr = editor.state.tr
          .insertText('lanterns', from, from + 7)
          .setMeta('composeSync', true);
        editor.view.dispatch(tr);
        const tr2 = editor.state.tr
          .insertText('harbour', from, from + 8)
          .setMeta('composeSync', true);
        editor.view.dispatch(tr2);
      }, 100) / 2;
    console.log(`document replace: ${ms.toFixed(3)} ms per swap`);
    expect(ms).toBeLessThan(8 * SLOWER);
    expect(editor.state.tr.getMeta(marksKey)).toBeUndefined();
    editor.destroy();
  });
});
