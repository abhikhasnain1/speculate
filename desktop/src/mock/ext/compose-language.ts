// Mock behaviour for the Compose language tools (engine v2/language.py): GET /v2/variants/:id/language, GET
// /v2/variants/:id/candidates and POST /v2/variants/:id/structure. They read; they never write, so they answer before the
// Compose format layer (compose.ts, which sorts after this file) would record a revision or end the redo line. The id may
// also be a text id: the Original, before the first swap makes a variant. Choosing is a write and lives in the core mock
// (`MockEngine.choose`), so it goes through the same change log, runs and undo as a click.
import type { MockEngine, MockResponse } from '../engine';
import { LEXICON_POS } from '../engine';
import type { LexiconForm, Mark } from '../../api/types';
import {
  POS_NAMES,
  acceptedMatch,
  bestWindow,
  guessTag,
  inflect,
  keepFormCandidates,
  lemmaOf,
  mockPos,
  mockRole,
  tagDetail,
} from '../language';
import type { MockCandidate } from '../language';
import { isSteerError, resolveSteer, steerInfo, steerOrder } from '../steering';
import type { MockSteer } from '../steering';
import type { ExtContext } from './index';

const MAX_WORDS = 60;

interface Core {
  ok(body: unknown, status?: number): MockResponse;
  err(code: string, message: string, status?: number, details?: unknown): MockResponse;
  nf(kind: string, id?: string): MockResponse;
  bad(message: string, field?: string): MockResponse;
  variantStore: Map<
    string,
    { id: string; current_text: string; group_id: string | null; revision: number; marks: Mark[] }
  >;
  texts: { id: string; original_text: string }[];
  groups: { id: string }[];
  find<T extends { id: string }>(list: readonly T[], id: string): T | undefined;
  lexicon(g: { id: string }): Record<string, LexiconForm[]>;
  groupMembers(g: {
    id: string;
  }): { chunk_id: string; text: string; rank: number; excluded: boolean }[];
  tokens(
    text: string,
  ): { char_start: number; char_end: number; text: string; is_word: boolean; pos: string | null }[];
}

interface Subject {
  id: string;
  text: string;
  groupId: string | null;
  revision: number;
  marks: Mark[];
}

function subjectOf(core: Core, id: string): Subject | null {
  const v = core.variantStore.get(id);
  if (v)
    return { id, text: v.current_text, groupId: v.group_id, revision: v.revision, marks: v.marks };
  const t = id.startsWith('txt_') ? core.texts.find((x) => x.id === id) : undefined;
  return t ? { id, text: t.original_text, groupId: null, revision: 0, marks: [] } : null;
}

const int = (v: string | undefined): number | null => {
  const n = v === undefined || v === '' ? NaN : Number(v);
  return Number.isInteger(n) ? n : null;
};

/** Source forms of a lemma in the lexicon, best passage first (the lexicon lists them in passage order). */
function bestOccurrence(e: LexiconForm | undefined) {
  if (!e || e.occurrences.length === 0) return null;
  return e.occurrences.reduce((a, b) => ((b.rank ?? 1e9) < (a.rank ?? 1e9) ? b : a));
}

export function handle(engineIn: MockEngine, ctx: ExtContext): MockResponse | null {
  if (ctx.seg[0] !== 'variants' || !ctx.seg[1]) return null;
  const sub = ctx.seg[2];
  const reads =
    (ctx.method === 'GET' && (sub === 'language' || sub === 'candidates')) ||
    (ctx.method === 'POST' && sub === 'structure');
  if (!reads) return null;
  const core = engineIn as unknown as Core;
  const subject = subjectOf(core, ctx.seg[1]);
  if (!subject) return core.nf(ctx.seg[1].startsWith('txt_') ? 'text' : 'variant', ctx.seg[1]);
  if (sub === 'structure') return structure(core, subject, ctx.body);
  const q = ctx.query;
  const cs = int(q.char_start);
  const ce = int(q.char_end);
  if (cs === null || ce === null || cs < 0 || cs > ce || ce > subject.text.length)
    return core.err(
      'invalid_span',
      'char_start and char_end must be integer offsets within the text.',
      422,
    );
  if (cs === ce) return core.err('not_a_word', 'Choose a word.', 422);
  const tokens = core.tokens(subject.text);
  const mark = subject.marks.find((m) => m.start === cs && m.end === ce);
  const token = tokens.find((t) => t.char_start === cs && t.char_end === ce);
  if (!mark && (!token || !token.is_word))
    return core.err('not_a_word', 'That span is not exactly one word.', 422);
  const current = subject.text.slice(cs, ce);
  const pos = mark ? mark.pos : (token!.pos ?? 'X');
  const original = mark ? mark.original : current;
  const groupId = q.group_id || subject.groupId;
  const group = groupId ? core.find(core.groups, groupId) : undefined;
  if (groupId && !group) return core.nf('group', groupId);
  if (sub === 'candidates')
    return candidates(core, subject, q, { cs, ce, pos, original, current, group });
  return language(core, subject, q, { cs, ce, pos, original, current, group, mark, tokens });
}

interface Slot {
  cs: number;
  ce: number;
  pos: string;
  original: string;
  current: string;
  group: { id: string } | undefined;
}

function slotTag(slot: Slot): string {
  return guessTag(slot.original, slot.pos);
}

function language(
  core: Core,
  subject: Subject,
  q: Record<string, string>,
  slot: Slot & { mark: Mark | undefined; tokens: ReturnType<Core['tokens']> },
): MockResponse {
  const { pos, current, group } = slot;
  const lemma = lemmaOf(current, pos);
  const tag = guessTag(current, pos);
  const detail = tagDetail(tag);
  const lex = group ? core.lexicon(group) : {};
  const lexical = pos === 'NOUN' || pos === 'VERB' || pos === 'ADJ' || pos === 'ADV';
  const line = [POS_NAMES[pos] ?? 'word'];
  if (detail) line.push(detail);
  if (lexical) line.push(`lemma ${lemma}`);
  const entries = Object.entries(lex).flatMap(([p, list]) => list.map((e) => ({ ...e, p })));
  const known = inflect(lemma, pos);
  const forms = known.map((e) => {
    const src = entries.find(
      (x) => x.form.toLowerCase() === e.form && (x.p === pos || x.lemma === lemma),
    );
    const best = bestOccurrence(src);
    return {
      ...e,
      in_sources: group ? Boolean(src) : null,
      passages: src ? src.occurrences.length : 0,
      rank: best?.rank ?? null,
      current: e.form === current.toLowerCase(),
      original: Boolean(slot.mark) && e.form === slot.original.toLowerCase(),
    };
  });
  const lemmaForms = entries
    .filter((e) => (e.lemma || '').toLowerCase() === lemma)
    .map((e) => ({ form: e.form, pos: e.p, count: e.occurrences.length }))
    .sort((a, b) => b.count - a.count || a.form.localeCompare(b.form));
  const words = slot.tokens
    .filter((t) => t.is_word)
    .map((t) => ({ text: t.text, pos: mockPos(t.text, LEXICON_POS) }));
  const at = slot.tokens.filter((t) => t.is_word).findIndex((t) => t.char_start === slot.cs);
  const out: Record<string, unknown> = {
    variant_id: subject.id,
    revision: subject.revision,
    char_start: slot.cs,
    char_end: slot.ce,
    word: current,
    original: slot.mark ? slot.original : null,
    pos,
    pos_name: POS_NAMES[pos] ?? 'word',
    tag,
    detail,
    lemma: lexical ? lemma : null,
    morph: {},
    line: line.join(' · '),
    role: mockRole(words, at),
    forms,
    lemma_forms: lexical ? lemmaForms : [],
    group_id: group ? group.id : null,
    generated: Boolean(
      slot.mark && slot.mark.chunk_id === null && slot.mark.current !== slot.mark.original,
    ),
  };
  if (q.keep_form === 'true' && group) {
    const base = (lex[pos] ?? []).filter((f) => f.form !== slot.original) as MockCandidate[];
    out.cycle_forms = keepFormCandidates(
      lex[pos] ?? [],
      pos,
      slot.original,
      slotTag(slot),
      current,
      base,
    ).map((c) => c.form);
  }
  return core.ok(out);
}

function candidates(
  core: Core,
  subject: Subject,
  q: Record<string, string>,
  slot: Slot,
): MockResponse {
  const { pos, original, current, group } = slot;
  if (!group) return core.bad('group_id is required.', 'group_id');
  const ranking = q.ranking || 'source';
  if (ranking !== 'source' && ranking !== 'theme')
    return core.bad('ranking must be one of source, theme.', 'ranking');
  let steer: MockSteer | null = null;
  if (ranking === 'theme') {
    // 3C: the steer comes as steer_theme_id, steer_label_id or steer_phrases (repeated, one per phrase)
    const raw: Record<string, unknown> = {};
    if (q.steer_theme_id) raw.theme_id = q.steer_theme_id;
    if (q.steer_label_id) raw.label_id = q.steer_label_id;
    if (q.steer_phrases) raw.phrases = q.steer_phrases.split('\n').filter(Boolean);
    if (q.steer_strength) raw.strength = Number(q.steer_strength);
    if (
      Object.keys(raw).length === 0 ||
      (raw.strength !== undefined && Object.keys(raw).length === 1)
    )
      return core.err(
        'invalid_steer',
        'Ranking by theme needs a theme: give theme_id, label_id or phrases.',
        422,
      );
    const r = resolveSteer(
      core as unknown as { ext: Record<string, unknown> },
      (group as { db_id?: string }).db_id ?? '',
      raw,
    );
    if (isSteerError(r)) return core.err(r.error.code, r.error.message, r.error.status);
    steer = r;
  }
  const lex = core.lexicon(group)[pos] ?? [];
  const keep = q.keep_form === 'true';
  const fitting = keep
    ? new Set(
        keepFormCandidates(lex, pos, original, slotTag(slot), current, []).map((c) =>
          c.form.toLowerCase(),
        ),
      )
    : null;
  type Item = {
    form: string;
    lemma: string;
    pos: string;
    rank: number | null;
    score: number | null;
    count: number;
    in_sources: boolean;
    generated: boolean;
    form_match: boolean;
    current: boolean;
    fit?: number | null;
  };
  const items: Item[] = [];
  for (const e of lex) {
    if (e.form.toLowerCase() === original.toLowerCase()) continue;
    const best = bestOccurrence(e);
    items.push({
      form: e.form,
      lemma: e.lemma || e.form.toLowerCase(),
      pos,
      rank: best?.rank ?? null,
      score: best?.score ?? null,
      count: e.occurrences.length,
      in_sources: true,
      generated: false,
      form_match: fitting === null ? true : fitting.has(e.form.toLowerCase()),
      current: e.form === current,
    });
  }
  if (fitting) {
    const have = new Set(items.map((i) => i.form.toLowerCase()));
    for (const m of keepFormCandidates(
      lex,
      pos,
      original,
      slotTag(slot),
      current,
      [],
    ) as MockCandidate[]) {
      if (m.generated && !have.has(m.form.toLowerCase()))
        items.push({
          form: m.form,
          lemma: m.lemma,
          pos,
          rank: null,
          score: null,
          count: 0,
          in_sources: false,
          generated: true,
          form_match: true,
          current: m.form === current,
        });
    }
  }
  const query = (q.q ?? '').trim().toLowerCase();
  const kept = query
    ? items.filter((i) => i.form.toLowerCase().includes(query) || i.lemma.includes(query))
    : items;
  // The click order (the lexicon's: best passage, then most distinctive), as the engine's rank_by_source: a stable sort
  // keeps it; made forms (no passage) go last, A to Z.
  kept.sort(
    (a, b) =>
      Number(!a.form_match) - Number(!b.form_match) ||
      (a.rank ?? 1e9) - (b.rank ?? 1e9) ||
      (a.generated && b.generated ? a.form.toLowerCase().localeCompare(b.form.toLowerCase()) : 0),
  );
  let listed: Item[] = kept;
  if (steer) {
    // the soft re-rank, among the words that fit the slot and then among those that do not (as the engine does)
    listed = [];
    for (const fitting of [true, false]) {
      const part = kept.filter((i) => i.form_match === fitting);
      const o = steerOrder(
        steer,
        part.map((i) => i.form),
      );
      listed.push(...o.order.map((i) => ({ ...part[i]!, fit: o.fit[i] ?? null })));
    }
  }
  const offset = Math.max(0, int(q.offset) ?? 0);
  const limit = Math.min(Math.max(1, int(q.limit) ?? 200), 500);
  return core.ok({
    variant_id: subject.id,
    revision: subject.revision,
    pos,
    original,
    word: current,
    group_id: group.id,
    ranking,
    keep_form: keep,
    query,
    total: listed.length,
    offset,
    steer: steer ? steerInfo(steer) : null,
    items: listed.slice(offset, offset + limit),
  });
}

function structure(core: Core, subject: Subject, body: Record<string, unknown>): MockResponse {
  for (const k of Object.keys(body))
    if (!['char_start', 'char_end', 'group_id'].includes(k))
      return core.err('invalid_request', 'The request contains unsupported fields.', 422, {
        fields: [k],
      });
  const cs = body.char_start;
  const ce = body.char_end;
  if (
    typeof cs !== 'number' ||
    typeof ce !== 'number' ||
    !Number.isInteger(cs) ||
    !Number.isInteger(ce) ||
    cs < 0 ||
    cs > ce ||
    ce > subject.text.length
  )
    return core.err(
      'invalid_span',
      'char_start and char_end must be integer offsets within the text.',
      422,
    );
  const words = core
    .tokens(subject.text)
    .filter((t) => t.is_word && t.char_start < ce && t.char_end > cs);
  if (words.length === 0) return core.err('not_a_word', 'Select at least one word.', 422);
  if (words.length > MAX_WORDS)
    return core.err('selection_too_long', `Select ${MAX_WORDS} words or fewer.`, 422, {
      limit: MAX_WORDS,
    });
  const pattern = words.map((t) => mockPos(t.text, LEXICON_POS));
  const groupId = typeof body.group_id === 'string' ? body.group_id : subject.groupId;
  const out = {
    variant_id: subject.id,
    revision: subject.revision,
    char_start: words[0]!.char_start,
    char_end: words[words.length - 1]!.char_end,
    pattern: words.map((t, i) => ({ text: t.text, pos: pattern[i]! })),
    group_id: groupId,
    needs_group: groupId === null,
    matches: [] as unknown[],
    checked: 0,
  };
  if (groupId === null) return core.ok(out);
  const group = core.find(core.groups, groupId);
  if (!group) return core.nf('group', groupId);
  const members = core.groupMembers(group).filter((m) => !m.excluded);
  out.checked = members.length;
  const found: {
    chunk_id: string;
    char_start: number;
    char_end: number;
    score: number;
    exact: boolean;
    rank: number;
    pattern: string[];
  }[] = [];
  for (const m of members) {
    const tagged = [...m.text.matchAll(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)].map((x) => ({
      start: x.index ?? 0,
      end: (x.index ?? 0) + x[0].length,
      pos: mockPos(x[0], LEXICON_POS),
    }));
    const hit = bestWindow(pattern, tagged);
    if (!hit || !acceptedMatch(hit.score, pattern.length)) continue;
    const win = tagged.slice(hit.at, hit.at + pattern.length);
    found.push({
      chunk_id: m.chunk_id,
      char_start: win[0]!.start,
      char_end: win[win.length - 1]!.end,
      score: Math.round(hit.score * 1000) / 1000,
      exact: hit.score >= 1 - 1e-9,
      rank: m.rank,
      pattern: win.map((w) => w.pos),
    });
  }
  found.sort((a, b) => b.score - a.score || a.rank - b.rank);
  out.matches = found.slice(0, 200);
  return core.ok(out);
}
