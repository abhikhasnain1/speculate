import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { SavedTheme, ThemeSpec, ThemeWordItem, ThemeWordsIn } from '../../../api/types';
import {
  Badge,
  Button,
  ConfirmDialog,
  Select,
  Segmented,
  Skeleton,
  Switch,
  toast,
} from '../../../ui';
import { OllamaDown } from '../../embed/OllamaDown';
import { plural } from '../lib/format';
import {
  ANCHOR_KINDS,
  CONTRAST_LABELS,
  CONTRAST_MODES,
  CONTRAST_NOTES,
  LIST_NOTES,
  LIST_TABS,
  LIST_TITLES,
  EMPTY_DRAFT,
  draftFromSpec,
  listsFor,
  parsePhrases,
  percentileText,
  percentileTitle,
  phraseAdvice,
  sameSpec,
  specFromDraft,
  stabilityText,
  themeTitle,
  usesText,
  weakMessage,
  type AnchorKind,
  type ThemeDraft,
  type ThemeSession,
  type WordListKey,
} from '../lib/themeWords';
import {
  useBuildVocabulary,
  useDeleteTheme,
  useSaveTheme,
  useSavedThemes,
  useThemeVocabulary,
  useThemeWords,
} from '../themeApi';
import { ThemeTopPassages } from './ThemeTopPassages';
import { ThemeWordDetail } from './ThemeWordDetail';

const ANCHOR_LABELS: Record<AnchorKind, string> = {
  search: 'Top passages',
  phrases: 'My phrases',
  both: 'Both',
};
const ANCHOR_TITLES: Record<AnchorKind, string> = {
  search: 'The anchor is the centre of the library’s own top passages for a search',
  phrases: 'The anchor is made of phrases you type (8 to 12 differently worded ones are steadiest)',
  both: 'Both: the top passages of a search and your phrases',
};
const LIBRARY = '__library__';
const LIMIT = 30;

export interface ThemeWordsPanelProps {
  dbId: string;
  sources: readonly { id: string; title: string }[];
  session: ThemeSession;
  onSession(patch: Partial<ThemeSession>): void;
  /** The text of the query on screen, when it is a plain text search ("use the top passages of this search"). */
  currentSearch: string | null;
  /** The panel switch (Passages / Theme words) the explorer draws at the top of the right column. */
  switcher: ReactNode;
  /** Searches for the theme with the word required, and shows the results. */
  onShowPassages(word: string, spec: Partial<ThemeSpec>): void;
  /** Opens one passage on the map and in the passages panel. */
  onOpenPassage(chunkId: string): void;
}

/**
 * Observe's Theme words panel: define a theme ("like this, not that"), then see three labelled lists of words, each
 * with its uses, its passages and where it stands among the library's words. It is opt-in: the right column shows
 * passages until the person switches to it, and nothing is computed until then.
 */
export function ThemeWordsPanel(p: ThemeWordsPanelProps) {
  const s = p.session;
  const [defineOpen, setDefineOpen] = useState(s.applied === null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [showWeak, setShowWeak] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const draft = s.draft;
  const setDraft = (patch: Partial<ThemeDraft>) => p.onSession({ draft: { ...draft, ...patch } });

  const vocab = useThemeVocabulary(p.dbId);
  const build = useBuildVocabulary(p.dbId);
  const saved = useSavedThemes(p.dbId);
  const saveTheme = useSaveTheme(p.dbId);
  const deleteTheme = useDeleteTheme(p.dbId);

  const built = useMemo(() => specFromDraft(draft), [draft]);
  const input: ThemeWordsIn | null = s.applied
    ? {
        theme: s.applied,
        limit: LIMIT,
        include_once: s.includeOnce,
        hide_names: s.hideNames,
        ...(s.scope ? { source_id: s.scope } : {}),
      }
    : null;
  const vocabVersion = `${vocab.data?.status ?? '?'}|${vocab.data?.words ?? 0}`;
  const words = useThemeWords(p.dbId, input, vocabVersion);
  const out = words.data;
  const busy = words.isFetching;
  const scopeTitle = s.scope ? (p.sources.find((x) => x.id === s.scope)?.title ?? null) : null;
  const name = s.appliedName || (s.applied ? themeTitle(draftFromSpec(s.applied)) : '');

  // A theme asked about for another book starts with that book's own list; the library goes back to the first route.
  const lists = out ? listsFor(out) : [];
  const shownKey: WordListKey = lists.some((l) => l.key === s.list)
    ? s.list
    : (lists[0]?.key ?? 'sounds_like');
  const shown = lists.find((l) => l.key === shownKey);

  const find = () => {
    if (!built.spec) return;
    const stored = savedSpec(saved.data, s.savedId);
    const keepsSaved = Boolean(s.savedId) && (stored === null || sameSpec(stored, built.spec));
    setExpanded(null);
    setShowWeak(false);
    p.onSession({
      applied: built.spec,
      appliedName: draft.name.trim() || themeTitle(draft),
      // Still the saved theme while the spec is unchanged (or the list has not caught up with a theme just saved).
      savedId: keepsSaved ? s.savedId : '',
    });
    setDefineOpen(false);
  };
  const useSaved = (id: string) => {
    if (id === LIBRARY) {
      p.onSession({ applied: null, appliedName: '', savedId: '', draft: { ...EMPTY_DRAFT } });
      setDefineOpen(true);
      return;
    }
    const t = saved.data?.find((x) => x.id === id);
    if (!t) return;
    setExpanded(null);
    p.onSession({
      draft: draftFromSpec(t.spec, t.name),
      applied: t.spec,
      appliedName: t.name,
      savedId: t.id,
    });
    setDefineOpen(false);
  };
  const save = async () => {
    if (!built.spec) return;
    const title = draft.name.trim() || themeTitle(draft);
    try {
      const t = await saveTheme.mutateAsync({
        id: s.savedId || undefined,
        name: title,
        spec: built.spec,
      });
      p.onSession({
        draft: { ...draft, name: t.name },
        applied: built.spec,
        appliedName: t.name,
        savedId: t.id,
      });
      toast({
        title: s.savedId ? `Updated “${t.name}”.` : `Saved “${t.name}” for this database.`,
        tone: 'success',
      });
    } catch (e) {
      toast({
        title: e instanceof Error ? e.message : 'The theme could not be saved.',
        tone: 'danger',
      });
    }
  };
  const remove = async () => {
    if (!s.savedId) return;
    try {
      await deleteTheme.mutateAsync(s.savedId);
      p.onSession({ savedId: '' });
      toast({ title: 'Theme deleted.', tone: 'success' });
    } catch (e) {
      toast({
        title: e instanceof Error ? e.message : 'The theme could not be deleted.',
        tone: 'danger',
      });
    }
  };

  // Searching for the words of the query on screen: "use the top passages of this search".
  const fromSearch = () =>
    p.currentSearch &&
    setDraft({
      anchor: draft.anchor === 'phrases' ? 'both' : draft.anchor,
      searchText: p.currentSearch,
    });

  const err = words.isError ? words.error : null;
  const errCode = err ? (err as { code?: string }).code : undefined;
  const stability = out?.stability ?? null;
  const weak = out?.weak?.weak ? out.weak : null;
  const hideLists = Boolean(weak) && !showWeak;

  return (
    <section className="sp-obs-panel sp-obs-thw" aria-label="Theme words" data-testid="theme-panel">
      <h2 className="sp-sr-only">Theme words</h2>
      <div className="sp-obs-panel__head">{p.switcher}</div>
      <div className="sp-obs-list sp-obs-thw__body" aria-busy={busy} data-busy={busy || undefined}>
        {busy ? <div className="sp-obs-busybar" aria-hidden="true" /> : null}
        <p className="t-meta sp-obs-thw__lead">
          Find the words of this database that carry a theme. A theme is {'“'}like this, not that
          {'”'}: it is closeness to what you describe minus closeness to what you don{'’'}t.
        </p>

        {/* ---------------------------------------------------------------- define */}
        <div
          className="sp-obs-thw__define"
          data-testid="theme-define"
          data-open={defineOpen || undefined}
        >
          <button
            type="button"
            className="sp-obs-sec__toggle"
            aria-expanded={defineOpen}
            data-testid="theme-define-toggle"
            onClick={() => setDefineOpen((v) => !v)}
          >
            <span className="sp-obs-sec__title">{s.applied ? 'The theme' : 'Define a theme'}</span>
            <span className="sp-obs-sec__note t-meta">
              {s.applied ? `${name} · ${anchorSummary(s.applied)}` : 'a search, or 8 to 12 phrases'}
            </span>
            <span aria-hidden="true">{defineOpen ? '−' : '+'}</span>
          </button>
          {defineOpen ? (
            <form
              className="sp-obs-thw__form"
              onSubmit={(e) => {
                e.preventDefault();
                find();
              }}
            >
              {(saved.data?.length ?? 0) > 0 ? (
                <div className="sp-obs-thw__field">
                  <span className="t-label" id="thw-saved">
                    Saved themes
                  </span>
                  <Select
                    label="Saved themes"
                    size="sm"
                    value={s.savedId || LIBRARY}
                    onValueChange={useSaved}
                    options={[
                      { value: LIBRARY, label: 'A new theme' },
                      ...(saved.data ?? []).map((t) => ({ value: t.id, label: t.name })),
                    ]}
                  />
                </div>
              ) : null}
              <div className="sp-obs-thw__field">
                <span className="t-label">The theme is like</span>
                <Segmented<AnchorKind>
                  label="What the theme is like"
                  size="sm"
                  value={draft.anchor}
                  onValueChange={(v) => setDraft({ anchor: v })}
                  options={ANCHOR_KINDS.map((k) => ({
                    value: k,
                    label: ANCHOR_LABELS[k],
                    title: ANCHOR_TITLES[k],
                  }))}
                />
              </div>
              {draft.anchor !== 'phrases' ? (
                <label className="sp-obs-thw__field">
                  <span className="t-label">Search for</span>
                  <span className="sp-obs-thw__row">
                    <input
                      className="sp-obs-input"
                      value={draft.searchText}
                      maxLength={300}
                      placeholder="science fiction"
                      data-testid="theme-search"
                      onChange={(e) => setDraft({ searchText: e.target.value })}
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={fromSearch}
                      disabledReason={p.currentSearch ? undefined : 'Run a text search first'}
                      title="Use the text of the search on screen"
                    >
                      This search
                    </Button>
                  </span>
                  <span className="t-meta">
                    The anchor is the centre of the 200 passages of this database that match it
                    best, so it is made of the library{'’'}s own words.
                  </span>
                </label>
              ) : null}
              {draft.anchor !== 'search' ? (
                <label className="sp-obs-thw__field">
                  <span className="t-label">Phrases, one per line</span>
                  <textarea
                    className="sp-obs-input"
                    rows={5}
                    value={draft.phrasesText}
                    data-testid="theme-phrases"
                    placeholder={
                      'a ray gun\nspace travel and starships\nrobots and artificial intelligence'
                    }
                    onChange={(e) => setDraft({ phrasesText: e.target.value })}
                  />
                  <span className="t-meta" data-testid="theme-phrase-advice">
                    {plural(parsePhrases(draft.phrasesText).length, 'phrase')}.{' '}
                    {phraseAdvice(parsePhrases(draft.phrasesText).length)}
                  </span>
                </label>
              ) : null}
              <div className="sp-obs-thw__field">
                <span className="t-label">Not like (the contrast)</span>
                <Select
                  label="Contrast"
                  size="sm"
                  value={draft.contrast}
                  onValueChange={(v) => setDraft({ contrast: v as ThemeDraft['contrast'] })}
                  options={CONTRAST_MODES.map((m) => ({
                    value: m,
                    label: CONTRAST_LABELS[m],
                    description: m === 'default' ? 'Recommended' : undefined,
                  }))}
                />
                <span className="t-meta">{CONTRAST_NOTES[draft.contrast]}</span>
                {draft.contrast === 'phrases' ? (
                  <textarea
                    className="sp-obs-input"
                    rows={3}
                    aria-label="Contrast phrases, one per line"
                    value={draft.contrastText}
                    placeholder={'ordinary everyday life\na pastoral nature poem'}
                    onChange={(e) => setDraft({ contrastText: e.target.value })}
                  />
                ) : null}
              </div>
              <div className="sp-obs-thw__field">
                <label className="t-label" htmlFor="thw-name">
                  Name (to save it)
                </label>
                <input
                  id="thw-name"
                  className="sp-obs-input"
                  value={draft.name}
                  maxLength={120}
                  placeholder={themeTitle({ ...draft, name: '' })}
                  onChange={(e) => setDraft({ name: e.target.value })}
                />
              </div>
              {built.problem ? (
                <p className="t-meta" role="status" data-testid="theme-problem">
                  {built.problem}
                </p>
              ) : null}
              <div className="sp-obs-thw__actions">
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  icon="search"
                  loading={busy}
                  disabledReason={built.problem || undefined}
                  data-testid="theme-find"
                >
                  Find words
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  icon="save"
                  loading={saveTheme.isPending}
                  disabledReason={built.problem || undefined}
                  onClick={() => void save()}
                  data-testid="theme-save"
                >
                  {s.savedId ? 'Update theme' : 'Save theme'}
                </Button>
                {s.savedId ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="trash"
                    loading={deleteTheme.isPending}
                    onClick={() => setConfirmDelete(true)}
                  >
                    Delete
                  </Button>
                ) : null}
              </div>
            </form>
          ) : null}
        </div>

        {/* ---------------------------------------------------------------- the answer */}
        {!s.applied ? (
          <p className="t-meta sp-obs-thw__hint" data-testid="theme-empty">
            Nothing is computed until you ask. Describe a theme above, then search for its words.
          </p>
        ) : (
          <>
            <div className="sp-obs-thw__summary" data-testid="theme-summary">
              <div className="sp-obs-thw__pills">
                <Badge tone="accent" title={name}>
                  {name}
                </Badge>
                {stability ? (
                  <Badge
                    tone={
                      stability.label === 'steady'
                        ? 'success'
                        : stability.label === 'wobbly'
                          ? 'warning'
                          : 'info'
                    }
                    title={`${stabilityText(stability)} ${stability.note}`}
                    data-testid="theme-stability"
                    data-label={stability.label}
                  >
                    {stability.label}
                  </Badge>
                ) : null}
              </div>
              {out ? (
                <p className="t-meta" data-testid="theme-anchor">
                  Anchor: {anchorText(out)}. Compared with {out.theme.contrast.label}.
                  {out.licence.passages_left_out > 0
                    ? ` ${plural(out.licence.passages_left_out, 'licence or front-matter passage')} left out.`
                    : ''}
                </p>
              ) : null}
              {stability ? (
                <p className="t-meta" data-testid="theme-stability-note">
                  {stabilityText(stability)} {stability.note}
                </p>
              ) : null}
            </div>

            <div className="sp-obs-thw__scope">
              <Select
                label="Words from"
                size="sm"
                value={s.scope || LIBRARY}
                onValueChange={(v) => {
                  setExpanded(null);
                  setShowWeak(false);
                  p.onSession({
                    scope: v === LIBRARY ? '' : v,
                    list: v === LIBRARY ? 'sounds_like' : 'best',
                  });
                }}
                options={[
                  { value: LIBRARY, label: 'Words from the whole library' },
                  ...p.sources.map((x) => ({
                    value: x.id,
                    label: `Most ${name} words in ${x.title}`,
                  })),
                ]}
              />
              <span title="Words used only once in the whole library. Some are coinages or typos; some are the best finds.">
                <Switch
                  label="Include words used once"
                  checked={s.includeOnce}
                  onCheckedChange={(v) => p.onSession({ includeOnce: v })}
                />
              </span>
              <span title="Names are marked, not removed. Hide them to leave them out of the lists.">
                <Switch
                  label="Hide names"
                  checked={s.hideNames}
                  onCheckedChange={(v) => p.onSession({ hideNames: v })}
                />
              </span>
            </div>

            {err ? (
              errCode === 'ollama_unavailable' ? (
                <OllamaDown onUp={() => void words.refetch()} />
              ) : (
                <div className="sp-obs-errorblock" role="alert" data-testid="theme-error">
                  <p>{err.message}</p>
                  <Button size="sm" variant="secondary" onClick={() => void words.refetch()}>
                    Try again
                  </Button>
                </div>
              )
            ) : !out ? (
              <div role="status" aria-label="Finding words" data-testid="theme-loading">
                <Skeleton height={14} />
                <Skeleton width="70%" height={14} />
                <Skeleton width="80%" height={14} />
              </div>
            ) : (
              <>
                {weak ? (
                  <div className="sp-obs-thw__weak" role="status" data-testid="theme-weak">
                    <p>{weakMessage(weak, name, scopeTitle)}</p>
                    <Button size="sm" variant="ghost" onClick={() => setShowWeak((v) => !v)}>
                      {showWeak ? 'Hide the words' : 'Show the closest words anyway'}
                    </Button>
                  </div>
                ) : null}
                {hideLists ? null : (
                  <>
                    <Segmented<WordListKey>
                      label="Word lists"
                      size="sm"
                      className="sp-obs-thw__tabs"
                      value={shownKey}
                      onValueChange={(v) => {
                        setExpanded(null);
                        p.onSession({ list: v });
                      }}
                      options={lists.map((l) => ({
                        value: l.key,
                        label: LIST_TABS[l.key],
                        title: LIST_TITLES[l.key],
                      }))}
                    />
                    {shown ? (
                      <div
                        className="sp-obs-thw__list"
                        data-testid="theme-list"
                        data-list={shown.key}
                      >
                        <h3 className="sp-obs-thw__h3">
                          {shown.key === 'best' && scopeTitle
                            ? `Most ${name} words in ${scopeTitle}`
                            : LIST_TITLES[shown.key]}
                        </h3>
                        <p className="t-meta">{LIST_NOTES[shown.key]}</p>
                        {!shown.available ? (
                          <VocabularyNotice
                            reason={shown.reason}
                            status={vocab.data}
                            starting={build.isPending}
                            error={build.isError ? build.error.message : undefined}
                            onBuild={() => build.mutate()}
                          />
                        ) : shown.words.length === 0 ? (
                          <p className="t-meta" data-testid="theme-list-empty">
                            No words to show{s.scope ? ' for this book' : ''}.
                          </p>
                        ) : (
                          <ol className="sp-obs-thw__words" aria-label={LIST_TITLES[shown.key]}>
                            {shown.words.map((w) => (
                              <WordRow
                                key={w.word}
                                word={w}
                                open={expanded === `${shownKey}:${w.word}`}
                                onToggle={() =>
                                  setExpanded((cur) =>
                                    cur === `${shownKey}:${w.word}`
                                      ? null
                                      : `${shownKey}:${w.word}`,
                                  )
                                }
                                detail={
                                  s.applied ? (
                                    <ThemeWordDetail
                                      dbId={p.dbId}
                                      word={w.word}
                                      theme={s.applied}
                                      scope={s.scope}
                                      themeName={name}
                                      onShowPassages={(word) => p.onShowPassages(word, s.applied!)}
                                      onOpenPassage={p.onOpenPassage}
                                    />
                                  ) : null
                                }
                              />
                            ))}
                          </ol>
                        )}
                      </div>
                    ) : null}
                  </>
                )}
                {s.applied ? (
                  <ThemeTopPassages
                    dbId={p.dbId}
                    theme={s.applied}
                    themeName={name}
                    passages={out.top_passages}
                    onOpenPassage={p.onOpenPassage}
                  />
                ) : null}
              </>
            )}
          </>
        )}
      </div>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this theme?"
        description={`“${name}” is removed from this database. Its word lists are not affected.`}
        confirmLabel="Delete theme"
        danger
        onConfirm={() => void remove()}
      />
    </section>
  );
}

function savedSpec(list: readonly SavedTheme[] | undefined, id: string): Partial<ThemeSpec> | null {
  return list?.find((t) => t.id === id)?.spec ?? null;
}

function anchorSummary(spec: Partial<ThemeSpec>): string {
  const bits: string[] = [];
  if (spec.search?.text) bits.push(`top passages for “${spec.search.text}”`);
  if (spec.phrases && spec.phrases.length > 0) bits.push(plural(spec.phrases.length, 'phrase'));
  return bits.join(' + ');
}

function anchorText(out: NonNullable<ReturnType<typeof useThemeWords>['data']>): string {
  const t = out.theme;
  const bits: string[] = [];
  if (t.search) bits.push(`the ${plural(t.search.passages, 'top passage')} for “${t.search.text}”`);
  if (t.phrases.length > 0) bits.push(plural(t.phrases.length, 'phrase'));
  return bits.join(' and ');
}

interface WordRowProps {
  word: ThemeWordItem;
  open: boolean;
  onToggle(): void;
  detail: ReactNode;
}

function WordRow({ word: w, open, onToggle, detail }: WordRowProps) {
  const btn = useRef<HTMLButtonElement>(null);
  // Escape closes the open word and puts focus back on it, as it does for any panel that opened below its button.
  useEffect(() => {
    if (!open) return undefined;
    const row = btn.current?.closest('li');
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      onToggle();
      btn.current?.focus();
    };
    row?.addEventListener('keydown', onKey);
    return () => row?.removeEventListener('keydown', onKey);
  }, [open, onToggle]);
  return (
    <li
      className="sp-obs-thw__item"
      data-testid="theme-word-row"
      data-word={w.word}
      data-open={open || undefined}
    >
      <button
        ref={btn}
        type="button"
        className="sp-obs-thw__word"
        aria-expanded={open}
        onClick={onToggle}
        data-testid="theme-word"
      >
        <span className="sp-obs-thw__w">
          {w.word}
          {w.name ? (
            <Badge
              tone="neutral"
              title="Looks like a name (written with a capital in mid-sentence). Names are marked, not removed."
            >
              name
            </Badge>
          ) : null}
          {w.once ? (
            <Badge
              tone="warning"
              title="Used once in the whole library: a coinage, a slip, or a rare find."
            >
              once
            </Badge>
          ) : null}
          {w.steady === true ? (
            <Badge
              tone="success"
              title="Stayed in the top 50 when the anchor was re-sampled"
              data-testid="word-steady"
            >
              steady
            </Badge>
          ) : w.steady === false ? (
            <Badge
              tone="neutral"
              title="Dropped out of the top 50 for some anchors"
              data-testid="word-wobbly"
            >
              wobbly
            </Badge>
          ) : null}
        </span>
        <span className="sp-obs-thw__meta t-meta">
          {usesText(w)}
          {' · '}
          <span title={percentileTitle(w.percentile)}>{percentileText(w.percentile)}</span>
        </span>
      </button>
      {open ? detail : null}
    </li>
  );
}

function VocabularyNotice({
  reason,
  status,
  starting,
  error,
  onBuild,
}: {
  reason?: string;
  status: ReturnType<typeof useThemeVocabulary>['data'];
  starting: boolean;
  error?: string;
  onBuild(): void;
}) {
  const building = status?.status === 'building';
  const job = status?.job?.progress;
  const frac = job && job.total > 0 ? Math.min(1, job.completed / job.total) : null;
  const minutes = status ? Math.max(1, Math.round(status.estimated_seconds / 60)) : null;
  return (
    <div className="sp-obs-thw__vocab" role="status" data-testid="theme-vocab">
      <p>{reason ?? 'The word list has not been prepared for this database yet.'}</p>
      {building ? (
        <>
          <div
            className="sp-obs-thw__bar"
            role="progressbar"
            aria-label="Preparing the word list"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={frac === null ? undefined : Math.round(frac * 100)}
          >
            <span style={{ width: `${Math.round((frac ?? 0.05) * 100)}%` }} />
          </div>
          <p className="t-meta" data-testid="theme-vocab-progress">
            Preparing the words
            {job ? `: ${job.completed.toLocaleString()} of ${job.total.toLocaleString()}` : ''}.
            This runs in the background; the other two lists work meanwhile.
          </p>
        </>
      ) : (
        <>
          <p className="t-meta">
            Every word the library uses is embedded once, then kept. For about{' '}
            {(status?.estimated_words ?? 0).toLocaleString()} words that takes about {minutes}{' '}
            {minutes === 1 ? 'minute' : 'minutes'} with a GPU, and it needs the embedding model
            running. It is redone only when the passages change.
          </p>
          <Button
            size="sm"
            variant="primary"
            icon="sparkles"
            loading={starting}
            onClick={onBuild}
            data-testid="theme-vocab-build"
          >
            {status?.status === 'stale' ? 'Prepare the word list again' : 'Prepare the word list'}
          </Button>
          {error ? (
            <p className="t-meta" role="alert">
              {error}
            </p>
          ) : null}
          {status?.status === 'failed' && status.error ? (
            <p className="t-meta" role="alert">
              The last try failed: {status.error.message}
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}
