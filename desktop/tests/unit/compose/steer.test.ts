// @vitest-environment node
// Theme steering and the drift meter in Compose (R11 3C): the pure logic (what is remembered, what a request carries, how the
// meter is put into words and into a bar) and the mock's steered click, candidate list and meter (it follows the engine).
import { describe, expect, it } from 'vitest';
import { unwrap } from '../../../src/api/client';
import { directMockApi } from '../../contract/helpers';
import {
  NO_STEER,
  activeSteer,
  choiceOf,
  driftBar,
  driftPending,
  driftReading,
  phrasesFromText,
  phrasesName,
  readSteer,
  steerKey,
  steerOf,
  steerQuery,
  writeSteer,
} from '../../../src/features/compose/lib/steer';
import type { DriftOut } from '../../../src/api/types';

class Store {
  map = new Map<string, string>();
  getItem = (k: string) => this.map.get(k) ?? null;
  setItem = (k: string, v: string) => void this.map.set(k, v);
  removeItem = (k: string) => void this.map.delete(k);
}

describe('steering choices', () => {
  it('turns typed text into a few clean phrases', () => {
    expect(
      phrasesFromText('  a ship  between\tthe stars \n\nA SHIP between the stars; the hum\n'),
    ).toEqual(['a ship between the stars', 'the hum']);
    expect(
      phrasesFromText(Array.from({ length: 30 }, (_, i) => `phrase ${i}`).join('\n')),
    ).toHaveLength(12);
    expect(phrasesFromText('   \n ; ')).toEqual([]);
    expect(phrasesName(['a very long phrase that goes on and on forever', 'b', 'c'])).toBe(
      'a very long phrase that goe… +2',
    );
  });

  it('sends nothing while steering is off: a click is exactly what it was', () => {
    const choice = choiceOf('theme', { id: 'thm_1', name: 'Sea' });
    expect(activeSteer({ on: false, choice })).toBeNull();
    expect(activeSteer({ on: true, choice: null })).toBeNull();
    expect(activeSteer({ on: true, choice })).toEqual({ theme_id: 'thm_1' });
    expect(steerOf(choiceOf('label', { id: 'lbl_1', name: 'Foggy' }))).toEqual({
      label_id: 'lbl_1',
    });
    expect(steerOf(choiceOf('phrases', { phrases: ['a', 'b'] }))).toEqual({ phrases: ['a', 'b'] });
    expect(steerOf(choiceOf('phrases', { phrases: [] }))).toBeNull();
  });

  it('asks the candidate list for the theme ranking only with a steer', () => {
    expect(steerQuery(null)).toBe('');
    expect(steerQuery({ theme_id: 'thm 1' })).toBe('&ranking=theme&steer_theme_id=thm%201');
    expect(steerQuery({ phrases: ['a b', 'c&d'], strength: 0.3 })).toBe(
      '&ranking=theme&steer_phrases=a%20b&steer_phrases=c%26d&steer_strength=0.3',
    );
    expect(steerKey({ label_id: 'l' })).toBe('l:l');
    expect(steerKey(null)).toBe('');
  });

  it('remembers the choice per text, and a damaged value is steering off', () => {
    const s = new Store();
    expect(readSteer('txt_a', s)).toEqual(NO_STEER);
    writeSteer('txt_a', { on: true, choice: choiceOf('theme', { id: 'thm_1', name: 'Sea' }) }, s);
    writeSteer('txt_b', { on: false, choice: choiceOf('phrases', { phrases: ['x'] }) }, s);
    expect(readSteer('txt_a', s)).toEqual({
      on: true,
      choice: { kind: 'theme', id: 'thm_1', name: 'Sea' },
    });
    expect(readSteer('txt_b', s).on).toBe(false);
    expect(readSteer('txt_b', s).choice).toMatchObject({ kind: 'phrases', phrases: ['x'] });
    expect(readSteer('txt_c', s)).toEqual(NO_STEER);
    writeSteer('txt_a', NO_STEER, s);
    expect(s.map.has('speculate.compose.steer.txt_a')).toBe(false);
    s.map.set('speculate.compose.steer.txt_d', '{"on":true,"choice":{"kind":"theme"}}');
    expect(readSteer('txt_d', s)).toEqual(NO_STEER);
    s.map.set('speculate.compose.steer.txt_e', 'not json');
    expect(readSteer('txt_e', s)).toEqual(NO_STEER);
  });
});

const ready = (over: Partial<DriftOut> = {}): DriftOut => ({
  variant_id: 'v',
  revision: 3,
  status: 'ready',
  swaps: 4,
  threshold: 2,
  delta: 0.012,
  units: 3.1,
  verdict: 'toward',
  noise: { mean: 0.001, sd: 0.004, trials: 80, low: -0.007, high: 0.009 },
  words: 150,
  long: false,
  movers: [],
  ...over,
});

describe('the drift meter in words and in a bar', () => {
  it('leads with the movement and what random swapping would do, never a bare percentage', () => {
    const r = driftReading(ready(), 'sea');
    expect(r.tone).toBe('toward');
    expect(r.headline).toBe('Moved toward “sea”: more than random swapping would explain.');
    expect(r.detail).toBe('3.1 noise units, against 80 random sets of the same 4 swaps.');
    expect(`${r.headline} ${r.detail}`).not.toMatch(/%/);
    expect(driftReading(ready({ verdict: 'away', units: -2.4 }), 'sea').headline).toBe(
      'Moved away from “sea”: more than random swapping would explain.',
    );
  });

  it('says no clear movement below the threshold', () => {
    const r = driftReading(ready({ verdict: 'none', units: 1.1 }), 'sea');
    expect(r.tone).toBe('flat');
    expect(r.headline).toBe('No clear movement yet.');
    expect(r.detail).toContain('under 2.0 noise units');
  });

  it('warns that long poems give a weaker signal, and speaks for the other states', () => {
    expect(driftReading(ready({ long: true }), 'sea').caution).toContain('weaker for long poems');
    expect(driftReading(ready(), 'sea').caution).toBeNull();
    expect(driftReading({ ...ready(), status: 'none', swaps: 0 }, 'sea').headline).toBe(
      'No swaps yet.',
    );
    expect(driftReading({ ...ready(), status: 'computing' }, 'sea').tone).toBe('busy');
    expect(
      driftReading({ ...ready(), status: 'failed', error: { code: 'x', message: 'down' } }, 'sea')
        .detail,
    ).toBe('down');
    expect(driftReading(undefined, 'sea').tone).toBe('busy');
    expect(driftPending({ ...ready(), status: 'computing' })).toBe(true);
    expect(driftPending(ready())).toBe(false);
  });

  it('places the band, zero and the poem on one bar', () => {
    const b = driftBar(ready())!;
    expect(b.zero).toBe(0.5);
    expect(b.bandLeft).toBeLessThan(b.zero);
    expect(b.bandRight).toBeGreaterThan(b.zero);
    expect(b.marker).toBeGreaterThan(b.bandRight);
    expect(b.outside).toBe(true);
    const inside = driftBar(ready({ delta: 0.002 }))!;
    expect(inside.outside).toBe(false);
    expect(inside.marker).toBeGreaterThan(inside.bandLeft);
    expect(inside.marker).toBeLessThan(inside.bandRight);
    for (const v of [b.bandLeft, b.bandRight, b.marker, inside.marker])
      expect(v).toBeGreaterThanOrEqual(0);
    for (const v of [b.bandLeft, b.bandRight, b.marker, inside.marker])
      expect(v).toBeLessThanOrEqual(1);
    expect(driftBar({ delta: undefined, noise: undefined })).toBeNull();
  });
});

describe('mock: steered click, candidate list and meter follow the engine', () => {
  async function setup() {
    const { api, engine } = directMockApi();
    const v = [...engine.variantStore.values()].find(
      (x) => x.group_id && x.current_text.length > 40,
    )!;
    const g = unwrap(await api.getGroup(v.group_id!)).group;
    const text = v.current_text;
    const noun = unwrap(await api.getVariant(v.id)).variant.tokens!.find(
      (t) => t.is_word && t.pos === 'NOUN',
    )!;
    return { api, engine, v, g, text, noun };
  }
  const PHRASES = ['rain on the harbour', 'salt and storm'];

  it('re-ranks the list toward the theme and leaves the plain list alone', async () => {
    const { api, v, g, noun } = await setup();
    const at = { char_start: noun.char_start, char_end: noun.char_end, group_id: g.id };
    const q = (extra: string) =>
      api.client.request<{
        ranking: string;
        steer: unknown;
        items: { form: string; fit?: number | null }[];
      }>(
        'GET',
        `/v2/variants/${v.id}/candidates?char_start=${at.char_start}&char_end=${at.char_end}&group_id=${at.group_id}${extra}`,
      );
    const plain = unwrap(await q(''));
    const steered = unwrap(await q(steerQuery({ phrases: PHRASES, strength: 1 })));
    expect(plain.ranking).toBe('source');
    expect(plain.steer).toBeNull();
    expect(plain.items.every((i) => i.fit === undefined)).toBe(true);
    expect(steered.ranking).toBe('theme');
    expect(steered.items.map((i) => i.form).sort()).toEqual(plain.items.map((i) => i.form).sort());
    expect(steered.items.map((i) => i.form)).not.toEqual(plain.items.map((i) => i.form));
    const fits = steered.items.map((i) => i.fit as number);
    expect(fits[0]).toBeGreaterThanOrEqual(fits[fits.length - 1]!);
    const noTheme = await api.client.request(
      'GET',
      `/v2/variants/${v.id}/candidates?char_start=${at.char_start}&char_end=${at.char_end}&group_id=${at.group_id}&ranking=theme`,
    );
    expect(noTheme.ok).toBe(false);
  });

  it('a steered click is an ordinary swap, and a plain click carries no steer', async () => {
    const { api, v, g, noun } = await setup();
    const rev = unwrap(await api.getVariant(v.id)).variant.revision;
    const out = unwrap(
      await api.cycleVariant(v.id, {
        expected_revision: rev,
        char_start: noun.char_start,
        char_end: noun.char_end,
        group_id: g.id,
        direction: 'next',
        steer: { phrases: PHRASES },
      }),
    );
    expect(out.candidate.steered).toBe(true);
    expect(out.candidate.steer?.kind).toBe('phrases');
    expect(
      out.variant.marks.some((m) => m.current === out.change.after.trim().split(/\s+/).pop()),
    ).toBe(true);
    const undone = unwrap(await api.undoVariant(v.id)).variant;
    expect(undone.marks).toHaveLength(Math.max(0, out.variant.marks.length - 1));
    const rev2 = undone.revision;
    const plain = unwrap(
      await api.cycleVariant(v.id, {
        expected_revision: rev2,
        char_start: noun.char_start,
        char_end: noun.char_end,
        group_id: g.id,
        direction: 'next',
      }),
    );
    expect(plain.candidate.steered).toBeUndefined();
    const bad = await api.cycleVariant(v.id, {
      expected_revision: plain.variant.revision,
      char_start: noun.char_start,
      char_end: noun.char_end,
      group_id: g.id,
      direction: 'next',
      steer: { theme_id: 'thm_missing' },
    });
    expect(bad.ok).toBe(false);
  });

  it('measures a version against its noise: nothing before a swap, a computing moment, then the band', async () => {
    const { api, g, text } = await setup();
    const t = unwrap(await api.createText({ title: 'Meter', text })).text;
    const v = unwrap(await api.createVariant(t.id, {})).variant;
    const drift = async (rev?: number) =>
      api.client.request<DriftOut>('POST', `/v2/variants/${v.id}/drift`, {
        steer: { phrases: PHRASES },
        ...(rev === undefined ? {} : { expected_revision: rev }),
      });
    expect(unwrap(await drift()).status).toBe('none');
    const toks = unwrap(await api.getVariant(v.id)).variant.tokens!.filter(
      (x) => x.is_word && x.pos === 'NOUN',
    );
    let rev = 0;
    for (const tok of toks.slice(0, 3).reverse()) {
      rev = unwrap(
        await api.cycleVariant(v.id, {
          expected_revision: rev,
          char_start: tok.char_start,
          char_end: tok.char_end,
          group_id: g.id,
          direction: 'next',
        }),
      ).variant.revision;
    }
    expect((await drift(rev - 1)).ok).toBe(false);
    const first = unwrap(await drift(rev));
    expect(first.status).toBe('computing');
    expect(first.swaps).toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r, 800));
    const done = unwrap(await drift(rev));
    expect(done.status).toBe('ready');
    expect(done.noise!.trials).toBe(80);
    expect(done.noise!.low).toBeLessThan(done.noise!.high);
    expect(['toward', 'away', 'none']).toContain(done.verdict);
    for (const m of done.movers ?? []) expect(Math.abs(m.units)).toBeGreaterThanOrEqual(2);
    expect((done.movers ?? []).length).toBeLessThanOrEqual(3);
  });
});
