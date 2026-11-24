import { useMemo, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { Button, Dialog, EmptyState, Icon, IconButton, SearchField, Skeleton } from '../../../ui';
import { ScreenFrame } from '../../../shell';
import { navigate } from '../../../app/router';
import { useTexts } from '../../../api/queries';
import { useApi, unwrap, qk } from '../deps';
import type { TextDetail, VariantSummary } from '../deps';
import { plural, relativeTime } from '../../library/format';
import { useComposeTabs } from '../session/tabs';
import '../compose.css';
import './compose-home.css';

/** How many texts are asked for their variants, and how many compositions are listed. */
const MAX_TEXTS = 30;
const MAX_RECENT = 12;

export interface RecentComposition {
  textId: string;
  textTitle: string;
  variant: VariantSummary;
}

/** Pure: every live variant of the given texts, most recently changed first. */
export function recentCompositions(
  details: readonly (TextDetail | undefined)[],
  limit = MAX_RECENT,
): RecentComposition[] {
  const rows: RecentComposition[] = [];
  for (const d of details) {
    if (!d) continue;
    for (const v of d.variants)
      if (!v.deleted_at) rows.push({ textId: d.id, textTitle: d.title, variant: v });
  }
  rows.sort((a, b) => b.variant.updated_at.localeCompare(a.variant.updated_at));
  return rows.slice(0, limit);
}

/** `#/compose`: where Compose starts. Resume an open tab, return to something recent, open a text or start a new one. */
export function ComposeHome() {
  const api = useApi();
  const texts = useTexts();
  const tabs = useComposeTabs((t) => t.tabs);
  const closeTab = useComposeTabs((t) => t.close);
  const [picking, setPicking] = useState(false);

  const all = useMemo(() => texts.data ?? [], [texts.data]);
  const candidates = useMemo(
    () =>
      [...all]
        .filter((t) => t.variant_count !== 0)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, MAX_TEXTS),
    [all],
  );
  const details = useQueries({
    queries: candidates.map((t) => ({
      queryKey: qk.texts.detail(t.id),
      queryFn: async ({ signal }: { signal: AbortSignal }) =>
        unwrap(await api.getText(t.id, { signal })).text,
    })),
  });
  const recent = recentCompositions(details.map((d) => d.data));
  const loadingRecent =
    texts.isPending || (recent.length === 0 && details.some((d) => d.isPending));

  const header = {
    title: 'Compose',
    subtitle: 'Swap the words of a text for passages from a paragraph group',
    primary: { label: 'Open a text…', icon: 'compose' as const, onClick: () => setPicking(true) },
    extra: (
      <Button icon="text-add" onClick={() => navigate('/texts?new=1')}>
        New text
      </Button>
    ),
  };

  return (
    <ScreenFrame header={header} documentName="Compose">
      <div
        className="cmp-home"
        data-testid="compose-home"
        data-empty={texts.isSuccess && all.length === 0 ? 'true' : undefined}
      >
        {texts.isSuccess && all.length === 0 ? (
          <EmptyState
            illustration="pages"
            title="Nothing to compose yet"
            description="Compose rewrites a text of your own, word by word, using passages you found in Observe. Start by adding a text, then come back here."
            actions={
              <>
                <Button variant="primary" icon="text-add" onClick={() => navigate('/texts?new=1')}>
                  New text
                </Button>
                <Button onClick={() => navigate('/observe')}>Find passages in Observe</Button>
              </>
            }
          />
        ) : (
          <>
            {tabs.length > 0 ? (
              <section aria-label="Open tabs" className="cmp-home__sec">
                <h2 className="cmp-home__h t-label">Open tabs</h2>
                <ul className="cmp-home__tabs">
                  {tabs.map((t) => (
                    <li key={t.textId} className="cmp-home__tab">
                      <button
                        type="button"
                        className="cmp-home__tabbtn"
                        onClick={() => navigate(`/compose/${t.textId}`)}
                      >
                        <Icon name="compose" size={18} />
                        <span className="cmp-home__tabname">{t.title}</span>
                        <span className="t-meta">Resume</span>
                      </button>
                      <IconButton
                        icon="close"
                        size="sm"
                        label={`Close the tab for ${t.title}`}
                        onClick={() => closeTab(t.textId)}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            <section aria-label="Recent compositions" className="cmp-home__sec">
              <h2 className="cmp-home__h t-label">Recent compositions</h2>
              {loadingRecent ? <Skeleton height={56} /> : null}
              {!loadingRecent && recent.length === 0 ? (
                <EmptyState
                  compact
                  illustration="tray"
                  title="No compositions yet"
                  description={`You have ${plural(all.length, 'text')}, but none has been composed on. Open one to start; pick a paragraph group there to swap words from.`}
                  actions={
                    <Button variant="primary" onClick={() => setPicking(true)}>
                      Open a text…
                    </Button>
                  }
                />
              ) : null}
              <ul className="cmp-home__recent">
                {recent.map((r) => (
                  <li key={r.variant.id}>
                    <button
                      type="button"
                      className="cmp-home__row"
                      onClick={() => navigate(`/compose/${r.textId}?variant=${r.variant.id}`)}
                    >
                      <Icon name="texts" size={20} />
                      <span className="cmp-home__main">
                        <span className="cmp-home__title">{r.textTitle}</span>
                        <span className="t-meta cmp-home__sub">
                          {r.variant.name}
                          {r.variant.group_name
                            ? ` · group “${r.variant.group_name}”`
                            : ' · no group yet'}
                        </span>
                      </span>
                      <span className="t-meta">{relativeTime(r.variant.updated_at)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
      </div>
      <OpenTextDialog open={picking} onOpenChange={setPicking} />
    </ScreenFrame>
  );
}

/** Searchable list of texts; choosing one opens it in Compose. */
export function OpenTextDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const texts = useTexts();
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const rows = texts.data ?? [];
    return needle
      ? rows.filter((t) => `${t.title} ${t.authors.join(' ')}`.toLowerCase().includes(needle))
      : rows;
  }, [texts.data, q]);
  const choose = (id: string) => {
    onOpenChange(false);
    setQ('');
    navigate(`/compose/${id}`);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Open a text in Compose" size="sm">
      <div className="cmp-home__pick">
        <SearchField
          size="sm"
          label="Search texts"
          placeholder="Search texts"
          value={q}
          onValueChange={setQ}
          bindShortcut={false}
        />
        <ul className="cmp-home__picklist" aria-label="Texts">
          {shown.map((t) => (
            <li key={t.id}>
              <button type="button" className="cmp-home__pickrow" onClick={() => choose(t.id)}>
                <span className="cmp-home__title" title={t.title}>
                  {t.title}
                </span>
                <span className="t-meta" title={t.authors.join(', ')}>
                  {t.authors.join(', ')}
                </span>
              </button>
            </li>
          ))}
          {texts.isSuccess && shown.length === 0 ? (
            <li className="t-meta">{q ? 'No text matches.' : 'No texts yet. Use New text.'}</li>
          ) : null}
        </ul>
      </div>
    </Dialog>
  );
}
