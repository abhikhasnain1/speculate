// Compose-only API calls the shared client lacks (format layer, whole-text revert, POS overrides).
// Keys are prefixed `compose`; shared variant keys come from src/api/queries/keys.ts.
import { useQuery } from '@tanstack/react-query';
import { unwrap, useApi, qk } from './deps';
import type {
  ApiResult,
  CandidateListOut,
  ChangedOut,
  CycleOut,
  DriftOut,
  LanguageOut,
  SteerIn,
  StructureOut,
} from './deps';
import { qs } from '../../api/client';
import { steerKey, steerQuery } from './lib/steer';

/** Run attributes exactly as the engine stores them (false/null/0 remove an attribute over a range). */
export interface EngineRun {
  start: number;
  end: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string | { ink: string; tint: number } | null;
  highlight?: string | { ink: string; tint: number } | null;
  case?: 'upper' | 'lower' | null;
  size_step?: number;
  font?: 'serif' | 'sans' | 'display' | 'mono' | null;
}

export interface EngineBlock {
  font?: 'serif' | 'sans' | 'display' | 'mono';
  size?: number;
  leading?: number;
  tracking?: number;
  align?: 'left' | 'center' | 'right' | 'justify';
  color?: string | { ink: string; tint: number };
  effects?: {
    preset?: string | null;
    marks?: Record<string, unknown>;
    passages?: Record<string, unknown>;
    text?: Record<string, unknown>;
  };
}

export interface FormatIn {
  expected_revision: number;
  block?: Record<string, unknown>;
  runs_set?: Record<string, unknown>[];
  runs_clear?: { start: number; end: number; attrs?: string[] }[];
}

export type PosChoice =
  | 'ADJ'
  | 'ADP'
  | 'ADV'
  | 'AUX'
  | 'CCONJ'
  | 'DET'
  | 'INTJ'
  | 'NOUN'
  | 'NUM'
  | 'PART'
  | 'PRON'
  | 'PROPN'
  | 'SCONJ'
  | 'VERB';
export const POS_CHOICES: readonly PosChoice[] = [
  'NOUN',
  'VERB',
  'ADJ',
  'ADV',
  'PROPN',
  'ADP',
  'AUX',
  'CCONJ',
  'DET',
  'INTJ',
  'NUM',
  'PART',
  'PRON',
  'SCONJ',
];
export const POS_LABEL: Record<string, string> = {
  NOUN: 'noun',
  VERB: 'verb',
  ADJ: 'adjective',
  ADV: 'adverb',
  PROPN: 'proper noun',
  ADP: 'preposition',
  AUX: 'auxiliary verb',
  CCONJ: 'conjunction',
  DET: 'determiner',
  INTJ: 'interjection',
  NUM: 'number',
  PART: 'particle',
  PRON: 'pronoun',
  SCONJ: 'subordinator',
  X: 'word',
};

/** Plural for the candidate strip ("5 of 23 nouns"). */
export function posPlural(pos: string, n: number): string {
  const base = POS_LABEL[pos] ?? 'word';
  if (n === 1) return base;
  if (base.endsWith('y') && !base.endsWith('ay')) return `${base.slice(0, -1)}ies`;
  if (base.endsWith('ion') || base.endsWith('ive') || base.endsWith('ue')) return `${base}s`;
  return base.endsWith('s') ? base : `${base}s`;
}

export function useComposeEndpoints() {
  const { client } = useApi();
  return {
    format: (id: string, body: FormatIn): Promise<ApiResult<ChangedOut>> =>
      client.request<ChangedOut>('POST', `/v2/variants/${id}/format`, body),
    revertAll: (id: string, expectedRevision: number): Promise<ApiResult<ChangedOut>> =>
      client.request<ChangedOut>('POST', `/v2/variants/${id}/revert`, {
        expected_revision: expectedRevision,
      }),
    /** The language line, role and forms of a word. `id` is a variant, or a text id for the Original. */
    language: (
      id: string,
      p: { start: number; end: number; groupId: string | null; keepForm: boolean },
      signal?: AbortSignal,
    ): Promise<ApiResult<LanguageOut>> =>
      client.request<LanguageOut>(
        'GET',
        `/v2/variants/${id}/language${qs({
          char_start: p.start,
          char_end: p.end,
          group_id: p.groupId,
          keep_form: p.keepForm ? 'true' : null,
        })}`,
        undefined,
        { signal },
      ),
    /** The ranked list of the words a click could swap in. */
    candidates: (
      id: string,
      p: {
        start: number;
        end: number;
        groupId: string;
        keepForm: boolean;
        /** Rank the list toward a theme (3C). Absent: the source order, as ever. */
        steer?: SteerIn | null;
        /** Only the words whose form or lemma contains this (the engine searches the whole list, not one page). */
        q?: string;
      },
      signal?: AbortSignal,
    ): Promise<ApiResult<CandidateListOut>> =>
      client.request<CandidateListOut>(
        'GET',
        `/v2/variants/${id}/candidates${qs({
          char_start: p.start,
          char_end: p.end,
          group_id: p.groupId,
          keep_form: p.keepForm ? 'true' : null,
          q: p.q ? p.q : null,
          limit: 500,
        })}${steerQuery(p.steer ?? null)}`,
        undefined,
        { signal },
      ),
    /** The poem drift meter: the cached answer, or the progress of the measurement in hand (asked again until ready). */
    drift: (
      id: string,
      body: { steer: SteerIn; expected_revision?: number },
      signal?: AbortSignal,
    ): Promise<ApiResult<DriftOut>> =>
      client.request<DriftOut>('POST', `/v2/variants/${id}/drift`, body, { signal }),
    /** The same swap a click makes, for a chosen word of the list or another form of the word. */
    choose: (
      id: string,
      body: {
        expected_revision: number;
        char_start: number;
        char_end: number;
        group_id: string;
        form: string;
        via: 'list' | 'forms';
      },
    ): Promise<ApiResult<CycleOut>> =>
      client.request<CycleOut>('POST', `/v2/variants/${id}/choose`, body),
    /** The part-of-speech pattern of a selected stretch and the closest matching stretch of each passage. */
    structure: (
      id: string,
      body: { char_start: number; char_end: number; group_id: string | null },
      signal?: AbortSignal,
    ): Promise<ApiResult<StructureOut>> =>
      client.request<StructureOut>(
        'POST',
        `/v2/variants/${id}/structure`,
        {
          char_start: body.char_start,
          char_end: body.char_end,
          ...(body.group_id ? { group_id: body.group_id } : {}),
        },
        { signal },
      ),
    posOverride: (
      id: string,
      tokenStart: number,
      pos: PosChoice | null,
      expectedRevision?: number,
    ): Promise<ApiResult<ChangedOut>> =>
      client.request<ChangedOut>('PUT', `/v2/variants/${id}/pos-overrides`, {
        token_start: tokenStart,
        pos,
        ...(expectedRevision === undefined ? {} : { expected_revision: expectedRevision }),
      }),
  };
}
export type ComposeEndpoints = ReturnType<typeof useComposeEndpoints>;

/** What the language tools ask about: one word of one version of the text. */
export interface WordQuery {
  /** The variant, or the text's id while the Original has no variant yet. */
  id: string;
  /** Rank the candidate list toward a theme (3C). */
  steer?: SteerIn | null;
  /** The variant's revision: any change makes the answer old. */
  revision: number;
  start: number;
  end: number;
  groupId: string | null;
  keepForm: boolean;
}

/** The language line, role and forms of a word: asked when the word panel opens, kept while the text stays as it is. */
export function useWordLanguage(q: WordQuery | null) {
  const api = useComposeEndpoints();
  return useQuery({
    queryKey: [
      'compose',
      'language',
      q?.id ?? '',
      q?.revision ?? 0,
      q?.start ?? 0,
      q?.end ?? 0,
      q?.groupId ?? '',
      q?.keepForm ?? false,
    ],
    enabled: q !== null,
    staleTime: Infinity,
    gcTime: 60_000,
    retry: false,
    queryFn: async ({ signal }) => unwrap(await api.language(q!.id, q!, signal)),
  });
}

/**
 * The ranked candidate list of a word. Only asked while the list is open. The engine sends the first 500; `q.q` asks it
 * to search the whole list (used when there are more words than that).
 */
export function useCandidateList(q: (WordQuery & { groupId: string; q?: string }) | null) {
  const api = useComposeEndpoints();
  return useQuery({
    queryKey: [
      'compose',
      'candidates',
      q?.id ?? '',
      q?.revision ?? 0,
      q?.start ?? 0,
      q?.end ?? 0,
      q?.groupId ?? '',
      q?.keepForm ?? false,
      steerKey(q?.steer ?? null),
      q?.q ?? '',
    ],
    enabled: q !== null,
    staleTime: Infinity,
    gcTime: 60_000,
    retry: false,
    queryFn: async ({ signal }) => unwrap(await api.candidates(q!.id, q!, signal)),
  });
}

/**
 * The drift meter of a version toward a theme. Asked only while `q` is given (the Theme panel is open and the version has
 * settled); asked again every 700 ms while the engine is still measuring; cached by revision, so going back to a
 * revision it has seen costs nothing. The last answer stays on screen while the next one is worked out.
 */
export function useDrift(q: { id: string; revision: number; steer: SteerIn } | null) {
  const api = useComposeEndpoints();
  return useQuery<DriftOut>({
    queryKey: ['compose', 'drift', q?.id ?? '', q?.revision ?? 0, steerKey(q?.steer ?? null)],
    enabled: q !== null,
    staleTime: Infinity,
    gcTime: 120_000,
    retry: false,
    refetchInterval: (query) => (query.state.data?.status === 'computing' ? 700 : false),
    queryFn: async ({ signal }) =>
      unwrap(await api.drift(q!.id, { steer: q!.steer, expected_revision: q!.revision }, signal)),
  });
}

/** The pattern of a selected stretch and where it matches in the passages. Asked after the selection settles. */
export function useStructure(
  q: { id: string; revision: number; start: number; end: number; groupId: string | null } | null,
) {
  const api = useComposeEndpoints();
  return useQuery({
    queryKey: [
      'compose',
      'structure',
      q?.id ?? '',
      q?.revision ?? 0,
      q?.start ?? 0,
      q?.end ?? 0,
      q?.groupId ?? '',
    ],
    enabled: q !== null,
    staleTime: Infinity,
    gcTime: 60_000,
    retry: false,
    queryFn: async ({ signal }) =>
      unwrap(
        await api.structure(
          q!.id,
          { char_start: q!.start, char_end: q!.end, group_id: q!.groupId },
          signal,
        ),
      ),
  });
}

/** Neighbouring passages of one chunk (context in the passages panel). */
export function useChunkContext(chunkId: string | undefined, enabled: boolean) {
  const api = useApi();
  return useQuery({
    queryKey: ['compose', 'context', chunkId ?? ''],
    enabled: enabled && Boolean(chunkId),
    queryFn: async ({ signal }) => {
      const main = unwrap(await api.getChunk(chunkId!, { signal })).chunk;
      const load = async (id: string | null) =>
        id ? unwrap(await api.getChunk(id, { signal })).chunk : null;
      const [before, after] = await Promise.all([
        load(main.neighbours.previous_id),
        load(main.neighbours.next_id),
      ]);
      return { main, before, after };
    },
  });
}

export { qk };
