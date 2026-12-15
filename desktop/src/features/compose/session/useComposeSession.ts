import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from '../../../ui';
import { useApi, unwrap, qk, ApiError, isRevisionConflict, joinActiveProject } from '../deps';
import type {
  Change,
  ChangedOut,
  CycleOut,
  Group,
  LexiconOut,
  Mark,
  SteerIn,
  Text,
  TextDetail,
  Token,
  Variant,
} from '../deps';
import { useComposeEndpoints } from '../api';
import type { EngineBlock, EngineRun, PosChoice } from '../api';
import { tokenize } from '../lib/tokenize';
import { patchTokens, tokenIndexStarting } from '../lib/tokens';
import { lastWord, leadLength } from '../../../lib/grammar';
import { resolveEffects, effectsPayload, engineThemeFor } from '../effects/presets';
import type { EffectsConfig } from '../effects/types';
import type { Hover } from '../lib/highlights';

/**
 * The paragraph group chosen for each text, kept while the app runs (every space keeps its state): leaving Compose
 * before the first swap, which is what binds a variant to a group, does not forget the choice.
 */
const chosenGroupByText = new Map<string, string>();
/** For tests: forget every remembered group choice. */
export function forgetChosenGroups(): void {
  chosenGroupByText.clear();
}

export interface LastCycle {
  start: number;
  end: number;
  before: string;
  after: string;
  candidate: CycleOut['candidate'] | null;
  source: CycleOut['source_chunk'];
  change: Change;
  direction: 1 | -1;
  /** True when this cycle bound the variant to the group. */
  boundNow: boolean;
}

export interface Conflict {
  boundGroupId: string;
  wantedGroupId: string;
}

const EMPTY_TOKENS: Token[] = [];
const MAX_QUEUE = 12;
const KEEP_FORM_KEY = 'speculate.compose.keepForm';

/** What one swap sends to the engine: a click's cycle, or a chosen word or form. `v` is the variant it applies to. */
type SwapSend = (
  v: Variant,
  latest: Variant,
  start: number,
  end: number,
) => Promise<
  { ok: true; data: CycleOut } | { ok: false; error: ConstructorParameters<typeof ApiError>[0] }
>;

function readKeepForm(): boolean {
  try {
    return localStorage.getItem(KEEP_FORM_KEY) === '1';
  } catch {
    return false;
  }
}

/** A missing thing (404) will not appear by asking again: fail at once. Anything else gets two more tries. */
const retryUnlessMissing = (count: number, e: unknown): boolean =>
  !(e instanceof ApiError && e.status === 404) && count < 2;

function describe(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function useComposeVariantQuery(id: string | null | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: qk.variants.detail(id ?? ''),
    enabled: Boolean(id),
    retry: retryUnlessMissing,
    // Tokens run to tens of thousands of objects: skip the deep structural comparison on every swap.
    structuralSharing: false,
    queryFn: async ({ signal }) => unwrap(await api.getVariant(id!, { signal })).variant,
  });
}

export interface SessionOptions {
  textId: string;
  variantParam?: string | null;
  groupParam?: string | null;
  /** Called before engine writes that must see the editor's pending typing first. */
  beforeWrite?: () => Promise<void>;
}

/**
 * One open composition: an editable text, one of its variants (or the Original, read-only until the first change),
 * and the paragraph group chosen or bound for it. All engine traffic and the cycle rules live here, away from the UI.
 */
export function useComposeSession({
  textId,
  variantParam,
  groupParam,
  beforeWrite,
}: SessionOptions) {
  const api = useApi();
  const qc = useQueryClient();
  const endpoints = useComposeEndpoints();
  const beforeWriteRef = useRef(beforeWrite);
  beforeWriteRef.current = beforeWrite;

  const textQ = useQuery({
    queryKey: qk.texts.detail(textId),
    retry: retryUnlessMissing,
    queryFn: async ({ signal }) => unwrap(await api.getText(textId, { signal })).text,
  });
  const text: TextDetail | undefined = textQ.data;

  // undefined: not decided yet. null: the Original.
  const [variantId, setVariantId] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!text || variantId !== undefined) return;
    const vs = text.variants;
    const wanted = variantParam && vs.some((v) => v.id === variantParam) ? variantParam : null;
    if (wanted) return setVariantId(wanted);
    if (variantParam === 'original') return setVariantId(null);
    const newest = [...vs].sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1))[0];
    setVariantId(newest ? newest.id : null);
  }, [text, variantId, variantParam]);

  const variantQ = useComposeVariantQuery(variantId);
  const variant: Variant | undefined = variantId ? variantQ.data : undefined;

  const [chosenGroupId, setChosenGroupState] = useState<string | null>(
    groupParam ?? chosenGroupByText.get(textId) ?? null,
  );
  const setChosenGroupId = useCallback(
    (gid: string | null) => {
      if (gid) chosenGroupByText.set(textId, gid);
      else chosenGroupByText.delete(textId);
      setChosenGroupState(gid);
    },
    [textId],
  );
  const groupId = variant?.group_id ?? chosenGroupId;
  const groupQ = useQuery({
    queryKey: qk.groups.detail(groupId ?? ''),
    retry: retryUnlessMissing,
    enabled: Boolean(groupId),
    queryFn: async ({ signal }) => unwrap(await api.getGroup(groupId!, { signal })).group,
  });
  const lexQ = useQuery({
    queryKey: qk.groups.lexicon(groupId ?? ''),
    enabled: Boolean(groupId),
    queryFn: async ({ signal }) => unwrap(await api.groupLexicon(groupId!, { signal })),
  });
  const changesQ = useQuery({
    queryKey: qk.variants.changes(variantId ?? ''),
    enabled: Boolean(variantId),
    queryFn: async ({ signal }) => unwrap(await api.variantChanges(variantId!, { signal })).changes,
  });
  const group: Group | undefined = groupQ.data;
  // A remembered group that was deleted meanwhile is forgotten, not offered again.
  const groupMissing = groupQ.error instanceof ApiError && groupQ.error.status === 404;
  useEffect(() => {
    if (groupMissing && !variant?.group_id && chosenGroupId) setChosenGroupId(null);
  }, [groupMissing, variant?.group_id, chosenGroupId, setChosenGroupId]);
  const lexicon: LexiconOut['lexicon'] | undefined = lexQ.data?.lexicon;
  const changes: Change[] = changesQ.data ?? [];

  const originalTokens = useMemo(
    () => (text ? tokenize(text.original_text) : EMPTY_TOKENS),
    [text],
  );
  const tokens: Token[] = variant?.tokens ?? (variantId ? EMPTY_TOKENS : originalTokens);
  const fullText = variant ? variant.current_text : (text?.original_text ?? '');
  const pages = variant ? variant.pages : (text?.pages ?? []);
  const marks: Mark[] = variant?.marks ?? [];

  const [pageIndex, setPageIndex] = useState(0);
  const pageCount = Math.max(1, pages.length);
  const safePage = Math.min(pageIndex, pageCount - 1);
  const page = pages[safePage] ?? { index: 0, char_start: 0, char_end: fullText.length };

  const [mode, setMode] = useState<'swap' | 'edit'>('swap');
  const [pending, setPending] = useState<{ start: number; end: number }[]>([]);
  const [lastCycle, setLastCycle] = useState<LastCycle | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [needGroup, setNeedGroup] = useState(0);
  const [announcement, setAnnouncement] = useState('');
  const [hover, setHover] = useState<Hover | null>(null);
  const [busy, setBusy] = useState(false);
  /**
   * "Keep the form": a click offers words in the tense and number of the word it replaces. Off by default, because it
   * changes which words a plain click can give (made forms of source words join the cycle); the choice is remembered.
   */
  const [keepForm, setKeepFormState] = useState(readKeepForm);
  const keepFormRef = useRef(keepForm);
  keepFormRef.current = keepForm;
  const setKeepForm = useCallback((on: boolean) => {
    keepFormRef.current = on;
    setKeepFormState(on);
    try {
      localStorage.setItem(KEEP_FORM_KEY, on ? '1' : '0');
    } catch {
      /* storage blocked: the choice lasts until the window closes */
    }
  }, []);

  /**
   * Theme steering (3C): while a steer is set, a click's candidates lean toward the theme. Set by the screen on every
   * render, read when the click is sent; null is a plain click, exactly as it was.
   */
  const steerRef = useRef<SteerIn | null>(null);

  // ---- effects (draft until committed, so the Effects drawer previews live)
  const stored = resolveEffects(
    variant?.format.block.effects as Parameters<typeof resolveEffects>[0],
    variant?.mark_theme ?? 'underline',
    variant?.passage_theme ?? 'hover_all',
  );
  const [draft, setDraft] = useState<EffectsConfig | null>(null);
  const effects = draft ?? stored;

  // ---- serial engine queue
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const queued = useRef(0);
  /** Swaps waiting or running, per word start: a second click on the same word before the first answered is a repeat. */
  const queuedAt = useRef(new Map<number, number>());
  const enqueue = useCallback(<T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.current.then(fn, fn);
    chain.current = run.catch(() => undefined);
    return run;
  }, []);

  const cacheVariant = useCallback(
    (id: string, next: Variant, keepTokensFrom?: Variant) => {
      qc.setQueryData<Variant>(qk.variants.detail(id), {
        ...next,
        tokens: next.tokens ?? keepTokensFrom?.tokens,
      });
    },
    [qc],
  );
  const current = useCallback(
    (id: string) => qc.getQueryData<Variant>(qk.variants.detail(id)),
    [qc],
  );
  const refreshVariant = useCallback(
    async (id: string) => {
      const fresh = unwrap(await api.getVariant(id)).variant;
      qc.setQueryData(qk.variants.detail(id), fresh);
      return fresh;
    },
    [api, qc],
  );
  const afterWrite = useCallback(
    (id: string) => {
      void qc.invalidateQueries({ queryKey: qk.variants.changes(id) });
      void qc.invalidateQueries({ queryKey: qk.texts.all });
      void qc.invalidateQueries({ queryKey: qk.projects.all });
    },
    [qc],
  );
  const report = useCallback((e: unknown) => {
    const message = describe(e);
    setAnnouncement(message);
    toast({ title: message, tone: 'danger' });
  }, []);

  // The variant the Original was promoted to, shared by every action that runs before the state catches up.
  const promoted = useRef<{ id: string; docId: string } | null>(null);
  const creating = useRef<Promise<Variant | null> | null>(null);
  const epoch = useRef(0);

  /**
   * Creates the variant on the first change to the Original. Returns it with tokens. Idempotent: queued swaps, edits
   * and formatting that all start from the Original share the one variant, whatever state their closure saw.
   */
  const ensureVariant = useCallback(async (): Promise<Variant | null> => {
    const known = variantId ?? promoted.current?.id ?? null;
    if (known) return current(known) ?? (await refreshVariant(known));
    if (creating.current) return creating.current;
    const mine = epoch.current;
    const made = (async (): Promise<Variant | null> => {
      try {
        const created = unwrap(await api.createVariant(textId, {})).variant;
        void joinActiveProject(api, qc, [{ kind: 'variant', id: created.id }]);
        const fresh = await refreshVariant(created.id);
        if (epoch.current === mine) {
          // The editor keeps the document it has: only the text's identity changes, not what is on the sheet.
          promoted.current = { id: created.id, docId: `orig:${textId}` };
          setVariantId(created.id);
        }
        void qc.invalidateQueries({ queryKey: qk.texts.all });
        return fresh;
      } catch (e) {
        report(e);
        return null;
      }
    })().finally(() => {
      creating.current = null;
    });
    creating.current = made;
    return made;
  }, [api, current, qc, refreshVariant, report, textId, variantId]);

  /** The text as the engine last returned it, read from the cache: not the render's, which can be a write behind. */
  const latestText = useCallback((): string => {
    const id = variantId ?? promoted.current?.id ?? null;
    const v = id ? current(id) : undefined;
    return v ? v.current_text : (textQ.data?.original_text ?? '');
  }, [current, textQ.data, variantId]);

  // ---- swapping: a click cycles, the language tools choose; both go through this one path
  const swapWord = useCallback(
    (token: Token, direction: 1 | -1, send: SwapSend): void => {
      if (!groupId) {
        setNeedGroup((n) => n + 1);
        return;
      }
      if (queued.current >= MAX_QUEUE) {
        toast({
          id: 'compose-swap-busy',
          title: 'Still swapping earlier words. Wait a moment, then click again.',
        });
        setAnnouncement('Still swapping earlier words. Wait a moment, then click again.');
        return;
      }
      queued.current += 1;
      setBusy(true);
      const start = token.char_start;
      let end = token.char_end;
      // The click was read from text that the swap ahead of it has not replaced yet: same word, new length.
      const repeat = (queuedAt.current.get(start) ?? 0) > 0;
      queuedAt.current.set(start, (queuedAt.current.get(start) ?? 0) + 1);
      void enqueue(async () => {
        try {
          let v = variantId ? (current(variantId) ?? null) : null;
          if (!v) v = await ensureVariant();
          if (!v) return;
          const tokensNow = v.tokens ?? [];
          const ti = tokenIndexStarting(tokensNow, start);
          const tok = ti === -1 ? undefined : tokensNow[ti];
          if (!tok || !tok.is_word || (tok.char_end !== end && !repeat)) return;
          end = tok.char_end;
          setPending((p) => [...p, { start, end }]);
          const run = async (retry: boolean): Promise<void> => {
            const latest = current(v.id) ?? v;
            const r = await send(v, latest, start, end);
            if (r.ok) {
              const out = r.data;
              const before = current(v.id);
              // The change may also carry the article before the word ("an apple" -> "a craft"): the word is what
              // the click was about, the article is patched into the tokens too, and everything after shifts.
              const wordBefore = lastWord(out.change.before);
              const wordAfter = lastWord(out.change.after);
              const articleShift =
                out.change.after.length -
                out.change.before.length -
                (wordAfter.length - wordBefore.length);
              if (before?.tokens) {
                const lead = leadLength(out.change.before);
                if (lead > 0) {
                  const old = out.change.before.slice(0, lead).trimEnd();
                  const fresh = out.change.after.slice(0, leadLength(out.change.after)).trimEnd();
                  const at = out.change.char_start ?? start - lead;
                  patchTokens(before.tokens, at, at + old.length, fresh);
                }
                patchTokens(before.tokens, start + articleShift, end + articleShift, wordAfter);
              }
              cacheVariant(v.id, out.variant, before);
              const boundNow = latest.group_id === null && out.variant.group_id !== null;
              setLastCycle({
                start: start + articleShift,
                end: start + articleShift + wordAfter.length,
                before: wordBefore,
                after: wordAfter,
                candidate: out.candidate,
                source: out.source_chunk,
                change: out.change,
                direction,
                boundNow,
              });
              setAnnouncement(
                out.change.kind === 'revert'
                  ? `${wordBefore} reverted to ${wordAfter}`
                  : `${wordBefore} replaced by ${wordAfter}`,
              );
              afterWrite(v.id);
              if (boundNow) void qc.invalidateQueries({ queryKey: qk.texts.all });
              return;
            }
            const code = r.error.code;
            if (code === 'stale_revision' && retry) {
              await refreshVariant(v.id);
              return run(false);
            }
            if (code === 'stale_revision') {
              await refreshVariant(v.id);
              toast({ title: 'The text changed elsewhere. Reloaded the latest version.' });
            } else if (code === 'variant_bound_to_other_group') {
              const d = r.error.details as { bound_group_id?: string } | null;
              setConflict({
                boundGroupId: d?.bound_group_id ?? v.group_id ?? '',
                wantedGroupId: groupId,
              });
            } else if (code === 'no_candidates') {
              // The candidate strip already says "No candidates" for this word. Only a group with no words at all
              // deserves a message of its own, and it says exactly that, once.
              const lex = qc.getQueryData<LexiconOut>(qk.groups.lexicon(groupId))?.lexicon;
              const none = lex !== undefined && Object.values(lex).every((l) => l.length === 0);
              if (none)
                toast({ id: 'compose-no-candidates', title: 'This group has no words at all.' });
              setAnnouncement('No candidates for this word in this group.');
            } else {
              report(new ApiError(r.error));
            }
          };
          await run(true);
        } catch (e) {
          report(e);
        } finally {
          setPending((p) => {
            const i = p.findIndex((x) => x.start === start && x.end === end);
            return i === -1 ? p : [...p.slice(0, i), ...p.slice(i + 1)];
          });
          queued.current -= 1;
          const n = (queuedAt.current.get(start) ?? 1) - 1;
          if (n > 0) queuedAt.current.set(start, n);
          else queuedAt.current.delete(start);
          if (queued.current === 0) setBusy(false);
        }
      });
    },
    [
      afterWrite,
      cacheVariant,
      current,
      ensureVariant,
      enqueue,
      groupId,
      qc,
      refreshVariant,
      report,
      variantId,
    ],
  );
  const cycle = useCallback(
    (token: Token, direction: 1 | -1): void =>
      swapWord(token, direction, (v, latest, start, end) =>
        api.cycleVariant(v.id, {
          expected_revision: latest.revision,
          char_start: start,
          char_end: end,
          group_id: groupId as string,
          direction: direction === 1 ? 'next' : 'prev',
          ...(keepFormRef.current ? { keep_form: true } : {}),
          ...(steerRef.current ? { steer: steerRef.current } : {}),
        }),
      ),
    [api, groupId, swapWord],
  );
  /** A chosen word of the ranked list (via "list") or another form of the word (via "forms"): the same swap as a click. */
  const choose = useCallback(
    (token: Token, form: string, via: 'list' | 'forms'): void =>
      swapWord(token, 1, (v, latest, start, end) =>
        endpoints.choose(v.id, {
          expected_revision: latest.revision,
          char_start: start,
          char_end: end,
          group_id: groupId as string,
          form,
          via,
        }),
      ),
    [endpoints, groupId, swapWord],
  );

  // ---- generic write helper
  const write = useCallback(
    async <R extends ChangedOut>(
      label: string,
      fn: (
        v: Variant,
      ) => Promise<
        { ok: true; data: R } | { ok: false; error: ConstructorParameters<typeof ApiError>[0] }
      >,
      opts: { refetch?: boolean; create?: boolean } = {},
    ): Promise<R | null> => {
      return enqueue(async () => {
        try {
          let v = variantId ? (current(variantId) ?? null) : null;
          if (!v && opts.create !== false) v = await ensureVariant();
          if (!v) return null;
          const r = await fn(current(v.id) ?? v);
          if (!r.ok) {
            if (r.error.code === 'stale_revision') {
              await refreshVariant(v.id);
              toast({
                title: `The text changed elsewhere. ${label} was not applied.`,
                tone: 'danger',
              });
            } else if (r.error.code === 'no_change') {
              /* nothing to do */
            } else report(new ApiError(r.error));
            return null;
          }
          if (opts.refetch) await refreshVariant(v.id);
          else cacheVariant(v.id, r.data.variant, current(v.id));
          afterWrite(v.id);
          return r.data;
        } catch (e) {
          if (isRevisionConflict(e)) toast({ title: 'The text changed elsewhere.' });
          else report(e);
          return null;
        }
      });
    },
    [afterWrite, cacheVariant, current, ensureVariant, enqueue, refreshVariant, report, variantId],
  );

  const editText = useCallback(
    async (edit: {
      char_start: number;
      char_end: number;
      replacement: string;
    }): Promise<boolean> => {
      const out = await write(
        'Your last edit',
        (v) => api.editVariant(v.id, { expected_revision: v.revision, ...edit }),
        { refetch: true },
      );
      return out !== null;
    },
    [api, write],
  );

  const formatBlockAndRuns = useCallback(
    async (payload: { block?: Record<string, unknown>; runs_set?: Record<string, unknown>[] }) => {
      const out = await write('That formatting', (v) =>
        endpoints.format(v.id, { expected_revision: v.revision, ...payload }),
      );
      return out !== null;
    },
    [endpoints, write],
  );

  const undo = useCallback(async (): Promise<boolean> => {
    await beforeWriteRef.current?.();
    if (!variantId) {
      toast({ title: 'Nothing to undo.' });
      return false;
    }
    const v = current(variantId);
    if (v && !v.can_undo) {
      toast({ title: 'Nothing to undo.' });
      return false;
    }
    const known = qc.getQueryData<Change[]>(qk.variants.changes(variantId)) ?? [];
    const out = await write('Undo', (cur) => api.undoVariant(cur.id, cur.revision), {
      create: false,
      refetch: true,
    });
    if (!out) return false;
    const target = known.find((c) => c.id === out.change.undoes);
    setLastCycle(null);
    setAnnouncement(
      target
        ? `Undid ${target.kind === ('format' as string) ? 'formatting' : `${target.before} to ${target.after}`}`
        : 'Undone',
    );
    return true;
  }, [api, current, qc, variantId, write]);

  const redo = useCallback(async (): Promise<boolean> => {
    await beforeWriteRef.current?.();
    if (!variantId) return false;
    const v = current(variantId);
    if (v && !v.can_redo) {
      toast({ title: 'Nothing to redo.' });
      return false;
    }
    const known = qc.getQueryData<Change[]>(qk.variants.changes(variantId)) ?? [];
    const out = await write('Redo', (cur) => api.redoVariant(cur.id, cur.revision), {
      create: false,
      refetch: true,
    });
    if (!out) return false;
    const target = known.find((c) => c.id === out.change.undoes);
    setLastCycle(null);
    setAnnouncement(
      target
        ? `Redid ${target.kind === ('format' as string) ? 'formatting' : `${target.before} to ${target.after}`}`
        : 'Redone',
    );
    return true;
  }, [api, current, qc, variantId, write]);

  /** Reverts every change. Resolves with the revert's change (its id is what Undo targets), or null when it failed. */
  const revertWhole = useCallback(async (): Promise<Change | null> => {
    await beforeWriteRef.current?.();
    const out = await write('Revert', (v) => endpoints.revertAll(v.id, v.revision), {
      create: false,
      refetch: true,
    });
    if (out) {
      setLastCycle(null);
      setAnnouncement('Reverted the whole text to the original.');
    }
    return out ? out.change : null;
  }, [endpoints, write]);

  /**
   * Undoes one named change, and only that one. The engine's undo always takes the newest change, so when something
   * else was done after it, this refuses instead of undoing the wrong thing.
   */
  const undoChange = useCallback(
    async (changeId: string): Promise<boolean> => {
      await beforeWriteRef.current?.();
      if (!variantId) return false;
      const out = await write(
        'Undo',
        async (cur) => {
          const list = unwrap(await api.variantChanges(cur.id)).changes;
          const undone = new Set<string | null>();
          for (const c of list) {
            if (c.kind === 'undo') undone.add(c.undoes);
            else if (c.kind === 'redo') undone.delete(c.undoes);
          }
          const newest = [...list]
            .reverse()
            .find((c) => c.kind !== 'undo' && c.kind !== 'redo' && !undone.has(c.id));
          if (!newest || newest.id !== changeId)
            return {
              ok: false as const,
              error: {
                code: 'not_latest',
                message:
                  'That revert can no longer be undone on its own, because the text has changed since. Use the Undo button to step back.',
                details: null,
                status: 409,
              },
            };
          return api.undoVariant(cur.id, cur.revision);
        },
        { create: false, refetch: true },
      );
      if (!out) return false;
      setLastCycle(null);
      setAnnouncement('Undid the revert');
      return true;
    },
    [api, variantId, write],
  );

  const posOverride = useCallback(
    async (tokenStart: number, pos: PosChoice | null): Promise<boolean> => {
      const out = await write(
        'Treat as',
        (v) => endpoints.posOverride(v.id, tokenStart, pos, v.revision),
        {
          refetch: true,
        },
      );
      return out !== null;
    },
    [endpoints, write],
  );

  const setPageBreaks = useCallback(
    async (offsets: number[]): Promise<boolean> => {
      const out = await write('The page break', (v) =>
        api.setPageBreaks(v.id, v.revision, offsets),
      );
      return out !== null;
    },
    [api, write],
  );

  const revertWord = useCallback(
    async (mark: Mark): Promise<boolean> => {
      await beforeWriteRef.current?.();
      return editText({ char_start: mark.start, char_end: mark.end, replacement: mark.original });
    },
    [editText],
  );

  // ---- variants and groups
  const selectVariant = useCallback((id: string | null) => {
    epoch.current += 1;
    promoted.current = null;
    setVariantId(id);
    setPageIndex(0);
    setLastCycle(null);
    setPending([]);
  }, []);
  const makeVariant = useCallback(
    async (body: {
      name?: string;
      group_id?: string | null;
      parent_variant_id?: string | null;
    }) => {
      try {
        const v = unwrap(await api.createVariant(textId, body)).variant;
        void joinActiveProject(api, qc, [{ kind: 'variant', id: v.id }]);
        await refreshVariant(v.id);
        void qc.invalidateQueries({ queryKey: qk.texts.all });
        selectVariant(v.id);
        return v;
      } catch (e) {
        report(e);
        return null;
      }
    },
    [api, qc, refreshVariant, report, selectVariant, textId],
  );
  const newVariant = useCallback(
    () => makeVariant(chosenGroupId ? { group_id: chosenGroupId } : {}),
    [makeVariant, chosenGroupId],
  );
  /** Stores an effect change still inside its debounce now (set below, where the effects commit lives). */
  const flushEffectsRef = useRef<() => Promise<void>>(() => Promise.resolve());
  const saveAsNew = useCallback(async () => {
    if (!variantId) return null;
    await beforeWriteRef.current?.();
    // the copy must carry the effect just chosen, not the one before it
    await flushEffectsRef.current();
    return makeVariant({
      parent_variant_id: variantId,
      name: `${variant?.name ?? 'Variant'} copy`,
    });
  }, [makeVariant, variant?.name, variantId]);
  /** "Create variant with this group": from the current variant when the engine allows it, else the Original. */
  const createVariantWithGroup = useCallback(
    async (gid: string) => {
      const body: { group_id: string; parent_variant_id?: string } = { group_id: gid };
      if (variantId) body.parent_variant_id = variantId;
      let r = await api.createVariant(textId, body);
      if (!r.ok && r.error.code === 'variant_bound_to_other_group' && body.parent_variant_id) {
        delete body.parent_variant_id;
        r = await api.createVariant(textId, body);
        if (r.ok)
          toast({
            title:
              'Started from the original text, because the current variant is bound to another group.',
          });
      }
      if (!r.ok) {
        report(new ApiError(r.error));
        return null;
      }
      const v = r.data.variant;
      void joinActiveProject(api, qc, [{ kind: 'variant', id: v.id }]);
      await refreshVariant(v.id);
      setChosenGroupId(gid);
      void qc.invalidateQueries({ queryKey: qk.texts.all });
      selectVariant(v.id);
      return v;
    },
    [api, qc, refreshVariant, report, selectVariant, setChosenGroupId, textId, variantId],
  );
  const renameVariant = useCallback(
    async (name: string) => {
      if (!variantId) return;
      try {
        const v = unwrap(await api.patchVariant(variantId, { name })).variant;
        cacheVariant(variantId, v, current(variantId));
        void qc.invalidateQueries({ queryKey: qk.texts.all });
      } catch (e) {
        report(e);
      }
    },
    [api, cacheVariant, current, qc, report, variantId],
  );
  /** Choose the paragraph group. Returns "conflict" when the variant is bound elsewhere. */
  const chooseGroup = useCallback(
    (gid: string): 'ok' | 'conflict' => {
      if (variant?.group_id && variant.group_id !== gid) {
        setConflict({ boundGroupId: variant.group_id, wantedGroupId: gid });
        return 'conflict';
      }
      setChosenGroupId(gid);
      return 'ok';
    },
    [variant?.group_id, setChosenGroupId],
  );

  // A variant that was deleted elsewhere (404): fall back to the Original with a word about it, not a skeleton forever.
  const variantGone = variantQ.error instanceof ApiError && variantQ.error.status === 404;
  useEffect(() => {
    if (!variantGone) return;
    toast({ title: 'That variant no longer exists. Showing the original text.' });
    void qc.invalidateQueries({ queryKey: qk.texts.all });
    selectVariant(null);
  }, [variantGone, qc, selectVariant]);

  // A new ?variant= or ?group= on the same text (a link from another screen) is honoured, not only the first one.
  const seenParams = useRef({ variantParam, groupParam });
  useEffect(() => {
    const seen = seenParams.current;
    if (seen.variantParam !== variantParam) {
      seen.variantParam = variantParam;
      if (variantParam === 'original') selectVariant(null);
      else if (variantParam && text?.variants.some((v) => v.id === variantParam))
        selectVariant(variantParam);
    }
    if (seen.groupParam !== groupParam) {
      seen.groupParam = groupParam;
      if (groupParam) setChosenGroupId(groupParam);
    }
  }, [variantParam, groupParam, text, selectVariant, setChosenGroupId]);

  // ---- effects commit (debounced)
  const commitTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** The effects waiting for the debounce, with the commit that will store them; null once sent. */
  const pendingFx = useRef<{
    cfg: EffectsConfig;
    commit: (cfg: EffectsConfig) => Promise<void>;
  } | null>(null);
  const commitEffects = useCallback(
    (cfg: EffectsConfig): Promise<void> => {
      return write('The effect', async (v) => {
        const effectsBlock = effectsPayload(cfg);
        const f = await endpoints.format(v.id, {
          expected_revision: v.revision,
          block: { effects: effectsBlock },
        });
        if (!f.ok) return f;
        const theme = engineThemeFor(cfg.marks.style);
        const p = unwrap(
          await api.patchVariant(v.id, {
            mark_theme: theme,
            passage_theme: cfg.passages.theme,
          }),
        ).variant;
        return {
          ok: true as const,
          data: { ...f.data, variant: { ...f.data.variant, ...pickThemes(p) } },
        };
      }).then(() => setDraft(null));
    },
    [api, endpoints, write],
  );
  const setEffects = useCallback(
    (cfg: EffectsConfig) => {
      setDraft(cfg);
      clearTimeout(commitTimer.current);
      if (!variantId) return; // the Original keeps a local draft until the first change creates a variant
      pendingFx.current = { cfg, commit: commitEffects };
      commitTimer.current = setTimeout(() => {
        pendingFx.current = null;
        void commitEffects(cfg);
      }, 350);
    },
    [commitEffects, variantId],
  );
  const flushEffects = useCallback(async () => {
    const waiting = pendingFx.current;
    if (!waiting) return;
    clearTimeout(commitTimer.current);
    pendingFx.current = null;
    await waiting.commit(waiting.cfg);
  }, []);
  flushEffectsRef.current = flushEffects;
  // Leaving Compose (another screen, text or the zine) inside the debounce still stores the effect just chosen.
  useEffect(() => () => void flushEffects(), [flushEffects]);
  // a draft made on the Original is stored once the variant exists
  useEffect(() => {
    if (variantId && variant && draft && !commitTimer.current) void commitEffects(draft);
  }, [variantId, variant?.id]);

  return {
    text: text as Text | undefined,
    textDetail: text,
    textLoading: textQ.isPending,
    textError: textQ.error,
    variantId,
    /** Identifies the document on the sheet: unchanged when the Original becomes its first variant. */
    docId:
      promoted.current && promoted.current.id === variantId
        ? promoted.current.docId
        : (variantId ?? `orig:${textId}`),
    variant,
    variantLoading: Boolean(variantId) && variantQ.isPending,
    variantError: variantQ.error,
    groupError: groupQ.error,
    lexiconError: lexQ.error,
    changesError: changesQ.error,
    /** Asks again for whichever of the text, variant, group, lexicon and changes failed to load. */
    retryLoad: () => {
      for (const q of [textQ, variantQ, groupQ, lexQ, changesQ]) if (q.isError) void q.refetch();
    },
    group,
    groupId,
    lexicon,
    changes,
    tokens,
    fullText,
    latestText,
    pages,
    page,
    pageIndex: safePage,
    pageCount,
    setPageIndex,
    marks,
    mode,
    setMode,
    pending,
    lastCycle,
    setLastCycle,
    conflict,
    clearConflict: () => setConflict(null),
    needGroup,
    announcement,
    hover,
    setHover,
    busy,
    effects,
    setEffects,
    /** Stores an effect change that is still waiting for its debounce. */
    flushEffects,
    bound: Boolean(variant?.group_id),
    block: (variant?.format.block ?? {}) as EngineBlock,
    runs: (variant?.format.runs ?? []) as unknown as EngineRun[],
    cycle,
    choose,
    keepForm,
    setKeepForm,
    steerRef,
    editText,
    format: formatBlockAndRuns,
    undo,
    redo,
    revertWhole,
    undoChange,
    revertWord,
    posOverride,
    setPageBreaks,
    selectVariant,
    newVariant,
    saveAsNew,
    createVariantWithGroup,
    renameVariant,
    chooseGroup,
    makeVariant,
    ensureVariant,
    patchVariantThemes: async (fields: {
      mark_theme?: Variant['mark_theme'];
      passage_theme?: Variant['passage_theme'];
    }) => {
      if (!variantId) return;
      try {
        const v = unwrap(await api.patchVariant(variantId, fields)).variant;
        cacheVariant(variantId, v, current(variantId));
      } catch (e) {
        report(e);
      }
    },
  };
}

function pickThemes(v: Variant): Pick<Variant, 'mark_theme' | 'passage_theme'> {
  return { mark_theme: v.mark_theme, passage_theme: v.passage_theme };
}

export type ComposeSession = ReturnType<typeof useComposeSession>;
