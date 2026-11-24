// Riso rules the zine mock enforces, mirroring engine/wisp_slice/v2/riso.py: conversion of every colour to ink colours
// when riso mode is switched on, the scan that refuses free colours while it is on, and settings validation.
import type { MockEngine, MockResponse } from './engine';
import { MAX_INKS } from '../features/zines/model';
import type { Page, RisoReport, RisoSettings } from '../features/zines/model';
import { RISO_CATALOGUE, nearestInk, toInkColour } from '../features/zines/riso';
import { EFFECT_COLOUR_KEYS } from '../features/compose/effects/types';

type J = Record<string, unknown>;
const INK_IDS = new Set(RISO_CATALOGUE.map((i) => i.id));
const COLOUR_KEYS = new Set<string>(EFFECT_COLOUR_KEYS);

// -------------------------------------------------------------------------------------------------- riso rules
function riso422(
  code: string,
  message: string,
  details: J,
): { code: string; message: string; details: J } {
  return { code, message, details };
}

function convertColourFields(
  v: unknown,
  inks: string[],
  paper: string,
  path: string,
  report: RisoReport['changed'],
  where: J,
): unknown {
  if (Array.isArray(v))
    return v.map((x) => convertColourFields(x, inks, paper, path, report, where));
  if (v && typeof v === 'object') {
    const o = v as J;
    const out: J = {};
    for (const [k, val] of Object.entries(o)) {
      if (
        COLOUR_KEYS.has(k) &&
        (typeof val === 'string' || (val && typeof val === 'object' && 'ink' in (val as J)))
      ) {
        const next = toInkColour(val as never, inks, paper);
        if (JSON.stringify(next) !== JSON.stringify(val))
          report.push({ ...where, path: `${path}.${k}`, from: val, to: next } as never);
        out[k] = next;
      } else out[k] = convertColourFields(val, inks, paper, `${path}.${k}`, report, where);
    }
    return out;
  }
  return v;
}

export function convertToRiso(
  pages: Page[],
  inks: string[],
  paper: string,
): { pages: Page[]; report: RisoReport } {
  const changed: RisoReport['changed'] = [];
  let count = 0;
  const conv = (holder: Record<string, unknown>, key: string, path: string, where: J) => {
    const val = holder[key];
    if (val === null || val === undefined) return;
    count += 1;
    const next = toInkColour(val as never, inks, paper);
    if (JSON.stringify(next) !== JSON.stringify(val)) {
      changed.push({ ...where, path, from: val, to: next } as never);
      holder[key] = next;
    }
  };
  const out = structuredClone(pages);
  out.forEach((page, pi) => {
    conv(page.background as never, 'color', 'background.color', { page_index: pi });
    page.frames.forEach((f, fi) => {
      const where = { page_index: pi, frame_index: fi, frame_id: f.id };
      const fr = f as unknown as Record<string, unknown>;
      for (const key of ['fill', 'stroke']) if (key in fr) conv(fr, key, key, where);
      if (
        f.type === 'text' ||
        f.type === 'composition' ||
        f.type === 'context' ||
        f.type === 'comp_context'
      ) {
        const block = fr.block as Record<string, unknown>;
        if (block && 'color' in block) conv(block, 'color', 'block.color', where);
        fr.block = convertColourFields(block ?? {}, inks, paper, 'block', changed, where);
        fr.effects = convertColourFields(fr.effects ?? {}, inks, paper, 'effects', changed, where);
      }
      if (f.type === 'text') {
        f.delta.runs.forEach((run, ri) => {
          for (const key of ['color', 'highlight'] as const)
            if (run[key]) conv(run as never, key, `delta.runs[${ri}].${key}`, where);
        });
      }
      if (f.type === 'image' && /^(riso|duotone):/.test(f.filter)) {
        const [kind, rest] = f.filter.split(':') as [string, string];
        const fixed = rest
          .split(',')
          .map((ink) =>
            inks.includes(ink)
              ? ink
              : nearestInk(RISO_CATALOGUE.find((c) => c.id === ink)?.hex ?? '#000000', inks, paper)
                  .ink,
          );
        const next = `${kind}:${fixed.join(',')}`;
        if (next !== f.filter) {
          changed.push({ ...where, path: 'filter', from: f.filter, to: next } as never);
          f.filter = next;
        }
      }
    });
  });
  return {
    pages: out,
    report: { changed, changed_count: changed.length, colour_count: count, inks, paper },
  };
}

export function scanFree(
  pages: Page[],
  riso: RisoSettings,
): { code: string; message: string; details: J } | null {
  if (!riso.enabled) return null;
  const check = (v: unknown, where: J): { code: string; message: string; details: J } | null => {
    if (typeof v === 'string' && /^#[0-9a-f]{3,6}$/i.test(v))
      return riso422(
        'riso_free_colour',
        'Riso mode uses ink colours: choose an ink and a tint, not a free colour.',
        { ...where, color: v },
      );
    if (
      v &&
      typeof v === 'object' &&
      'ink' in (v as J) &&
      !riso.inks.includes(String((v as J).ink))
    )
      return riso422('riso_ink_not_in_set', "That ink is not one of this zine's inks.", {
        ...where,
        ink: (v as J).ink,
        inks: riso.inks,
      });
    return null;
  };
  for (let pi = 0; pi < pages.length; pi++) {
    const page = pages[pi]!;
    const bg = check(page.background.color, { page_index: pi, field: 'background.color' });
    if (bg) return bg;
    for (const f of page.frames) {
      const fr = f as unknown as J;
      for (const key of ['fill', 'stroke']) {
        const e = key in fr ? check(fr[key], { page_index: pi, frame_id: f.id, field: key }) : null;
        if (e) return e;
      }
      if (f.type === 'text') {
        for (const run of f.delta.runs)
          for (const key of ['color', 'highlight'] as const) {
            const e = check(run[key], {
              page_index: pi,
              frame_id: f.id,
              field: `delta.runs.${key}`,
            });
            if (e) return e;
          }
      }
    }
  }
  return null;
}

export function cleanRiso(
  engine: MockEngine,
  value: unknown,
  current: RisoSettings,
): { riso?: RisoSettings; error?: MockResponse } {
  if (value === undefined || value === null) return { riso: current };
  const v = value as Partial<RisoSettings>;
  const next: RisoSettings = {
    enabled: v.enabled ?? current.enabled,
    inks: v.inks ?? current.inks,
    paper: (v.paper ?? current.paper).toUpperCase(),
  };
  if (
    !Array.isArray(next.inks) ||
    next.inks.length > MAX_INKS ||
    new Set(next.inks).size !== next.inks.length ||
    next.inks.some((i) => !INK_IDS.has(i))
  )
    return {
      error: engine.err(
        'invalid_riso',
        `riso.inks is a list of 1-${MAX_INKS} distinct ink ids from the catalogue.`,
        422,
      ),
    };
  if (next.enabled && next.inks.length === 0)
    return { error: engine.err('invalid_riso', `Riso mode needs 1-${MAX_INKS} inks.`, 422) };
  if (!/^#[0-9a-f]{6}$/i.test(next.paper))
    return { error: engine.err('invalid_riso', 'riso.paper must be a #RRGGBB colour.', 422) };
  return { riso: next };
}
