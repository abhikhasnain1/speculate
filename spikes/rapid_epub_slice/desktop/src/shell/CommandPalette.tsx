import { useEffect, useMemo, useState } from 'react';
import { Command as Cmdk } from 'cmdk';
import { ErrorState, Icon, Kbd, usePortalContainer } from '../ui';
import type { Command, IconName } from '../ui';
import { navigate } from '../app/router';
import { useAllCommands, runCommand, visibleCommands, NOT_RECENT } from './commands';
import { shellStore } from './shellState';
import { KIND_LABEL, routeFor, useRecents, useRecordRecent, useSearch } from './api';
import { usePrefs } from './prefs';
import { errorMessage } from './errors';

/** How long the palette waits after the last keystroke before it searches the library. */
export const SEARCH_DEBOUNCE_MS = 200;

/** `value`, but only after it has stopped changing for `ms`. Clearing is immediate. */
export function useDebounced<T>(value: T, ms: number): T {
  const [out, setOut] = useState(value);
  useEffect(() => {
    if (value === '' || ms <= 0) {
      setOut(value);
      return undefined;
    }
    const t = window.setTimeout(() => setOut(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return out;
}

/**
 * True when the library results should be listed above the commands: something the user typed matches an item's name
 * at least as well as it matches any command, so Enter opens what they typed and not a loosely matching command.
 */
export function entitiesFirst(
  query: string,
  entityTitles: readonly string[],
  commands: readonly Command[],
): boolean {
  if (!query.trim() || entityTitles.length === 0) return false;
  const best = (xs: readonly (string | undefined)[][]) =>
    xs.reduce((m, f) => Math.max(m, matchScore(query, ...f)), 0);
  const entity = best(entityTitles.map((t) => [t]));
  const command = best(commands.map((c) => [c.title]));
  return entity >= 60 && entity >= command;
}

const KIND_ICON: Record<string, IconName> = {
  source: 'sources',
  collection: 'collections',
  db: 'databases',
  group: 'layers',
  text: 'texts',
  variant: 'texts',
  zine: 'zines',
  project: 'projects',
};

/** Case-insensitive subsequence match with a small score; higher is better, 0 is no match. */
export function matchScore(query: string, ...fields: (string | undefined)[]): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  let best = 0;
  for (const f of fields) {
    const t = (f ?? '').toLowerCase();
    if (!t) continue;
    if (t === q) best = Math.max(best, 100);
    else if (t.startsWith(q)) best = Math.max(best, 80);
    else if (t.includes(q)) best = Math.max(best, 60);
    else {
      let i = 0;
      for (const ch of t) if (ch === q[i]) i += 1;
      if (i === q.length) best = Math.max(best, 20);
    }
  }
  return best;
}

export function filterCommands(
  cmds: readonly Command[],
  query: string,
  recentIds: readonly string[],
): Command[] {
  const scored = cmds
    .map((c) => ({
      c,
      s: matchScore(query, c.title, c.subtitle, c.section, ...(c.keywords ?? [])),
      r: recentIds.indexOf(c.id),
    }))
    .filter((x) => x.s > 0);
  scored.sort((a, b) => {
    if (query.trim() === '') {
      const ar = a.r === -1 ? 99 : a.r;
      const br = b.r === -1 ? 99 : b.r;
      if (ar !== br) return ar - br;
      return 0;
    }
    return b.s - a.s;
  });
  return scored.map((x) => x.c);
}

export function CommandPalette() {
  const open = shellStore.use((s) => s.paletteOpen);
  const mode = shellStore.use((s) => s.paletteMode);
  const container = usePortalContainer();
  const [query, setQuery] = useState('');
  const all = useAllCommands();
  const recentIds = usePrefs((p) => p.recentCommandIds);
  const record = useRecordRecent();
  // The palette searches names only (semantic passage search is for the Search page) and waits for a pause in typing.
  const wanted = useDebounced(query, SEARCH_DEBOUNCE_MS);
  const search = useSearch(wanted, { limit: 20, semantic: false });
  const recents = useRecents(6, open);
  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const close = () => shellStore.set({ paletteOpen: false });
  const commands = useMemo(
    () => (mode === 'search' ? [] : filterCommands(visibleCommands(all), query, recentIds)),
    [all, query, recentIds, mode, open],
  );
  const searching = query.trim().length > 0;
  const settled = wanted.trim() === query.trim();
  const results = searching && search.data ? search.data.results : [];
  const failed = searching && settled && search.isError;
  const listFirst = entitiesFirst(
    query,
    results.map((r) => r.title),
    commands,
  );
  const grouped = useMemo(() => {
    const m = new Map<string, typeof results>();
    for (const r of results) m.set(r.kind, [...(m.get(r.kind) ?? []), r]);
    return [...m.entries()];
  }, [results]);

  const bySection = useMemo(() => {
    const m = new Map<string, Command[]>();
    const showRecent = !searching && mode === 'all';
    const recentCmds = showRecent
      ? commands.filter((c) => recentIds.includes(c.id) && !NOT_RECENT.has(c.id)).slice(0, 4)
      : [];
    if (recentCmds.length) m.set('Recent commands', recentCmds);
    for (const c of commands) {
      if (recentCmds.includes(c)) continue;
      const k = c.section ?? 'Commands';
      m.set(k, [...(m.get(k) ?? []), c]);
    }
    return [...m.entries()];
  }, [commands, recentIds, searching, mode]);

  const openEntity = (kind: string, id: string, parent?: Record<string, string> | null) => {
    close();
    navigate(routeFor(kind, id, parent));
    record.mutate({ kind, id });
  };
  const seeAll = () => {
    close();
    navigate(`/search?q=${encodeURIComponent(query.trim())}`);
  };

  const commandBlock = (
    <>
      {bySection.map(([section, cmds]) => (
        <Cmdk.Group key={section} heading={section} className="sp-cmdk__group">
          {cmds.map((c) => (
            <Cmdk.Item
              key={c.id}
              value={`cmd:${c.id}`}
              disabled={Boolean(c.disabledReason)}
              onSelect={() => {
                close();
                runCommand(c);
              }}
              className="sp-cmdk__item"
            >
              {c.icon ? <Icon name={c.icon} size={18} /> : <span className="sp-cmdk__noicon" />}
              <span className="sp-cmdk__title">{c.title}</span>
              {c.disabledReason ? (
                <span className="t-meta">{c.disabledReason}</span>
              ) : c.subtitle ? (
                <span className="t-meta">{c.subtitle}</span>
              ) : null}
              {c.shortcut ? <Kbd shortcut={c.shortcut} /> : null}
            </Cmdk.Item>
          ))}
        </Cmdk.Group>
      ))}
    </>
  );
  const entityBlock = (
    <>
      {!searching && (recents.data?.length ?? 0) > 0 ? (
        <Cmdk.Group heading="Recent" className="sp-cmdk__group">
          {recents.data!.map((r) => (
            <Cmdk.Item
              key={`${r.kind}:${r.id}`}
              value={`recent:${r.kind}:${r.id}`}
              onSelect={() => openEntity(r.kind, r.id, r.parent)}
              className="sp-cmdk__item"
            >
              <Icon name={KIND_ICON[r.kind] ?? 'file'} size={18} />
              <span className="sp-cmdk__title">{r.name}</span>
              <span className="t-meta">{(KIND_LABEL[r.kind] ?? r.kind).replace(/s$/, '')}</span>
            </Cmdk.Item>
          ))}
        </Cmdk.Group>
      ) : null}
      {!searching && recents.isError ? (
        <ErrorState
          compact
          title="Recent items did not load"
          message={errorMessage(recents.error)}
          retrying={recents.isFetching}
          onRetry={() => void recents.refetch()}
        />
      ) : null}
      {failed ? (
        <ErrorState
          compact
          title="Search failed"
          message={errorMessage(search.error, 'The engine did not answer.')}
          retrying={search.isFetching}
          onRetry={() => void search.refetch()}
        />
      ) : null}
      {searching && !failed && (!settled || (search.isFetching && results.length === 0)) ? (
        <div className="sp-cmdk__empty" role="status">
          Searching…
        </div>
      ) : null}
      {grouped.map(([kind, items]) => (
        <Cmdk.Group key={kind} heading={KIND_LABEL[kind] ?? kind} className="sp-cmdk__group">
          {items.map((r) => (
            <Cmdk.Item
              key={`${r.kind}:${r.id}`}
              value={`res:${r.kind}:${r.id}`}
              onSelect={() => openEntity(r.kind, r.id, r.parent)}
              className="sp-cmdk__item"
            >
              <Icon name={KIND_ICON[r.kind] ?? 'file'} size={18} />
              <span className="sp-cmdk__title">{r.title}</span>
              {r.subtitle ? <span className="t-meta">{r.subtitle}</span> : null}
            </Cmdk.Item>
          ))}
        </Cmdk.Group>
      ))}
    </>
  );

  return (
    <Cmdk.Dialog
      open={open}
      onOpenChange={(o) => shellStore.set({ paletteOpen: o })}
      label={mode === 'search' ? 'Search' : 'Command palette'}
      shouldFilter={false}
      container={container}
      overlayClassName="sp-overlay"
      contentClassName="sp-cmdk"
      loop
    >
      <div className="sp-cmdk__inputrow">
        <Icon name="search" size={18} />
        <Cmdk.Input
          value={query}
          onValueChange={setQuery}
          placeholder={mode === 'search' ? 'Search your library' : 'Type a command or search'}
          className="sp-cmdk__input"
          aria-label={mode === 'search' ? 'Search' : 'Command palette'}
        />
        <Kbd shortcut="Esc" />
      </div>
      <Cmdk.List className="sp-cmdk__list">
        <Cmdk.Empty className="sp-cmdk__empty">
          {mode === 'search' && !searching ? 'Type to search your library.' : 'Nothing found.'}
        </Cmdk.Empty>
        {listFirst ? entityBlock : null}
        {commandBlock}
        {listFirst ? null : entityBlock}
        {searching ? (
          <Cmdk.Group className="sp-cmdk__group" heading="">
            <Cmdk.Item value="see-all" onSelect={seeAll} className="sp-cmdk__item">
              <Icon name="arrow-right" size={18} />
              <span className="sp-cmdk__title">See all results for “{query.trim()}”</span>
            </Cmdk.Item>
          </Cmdk.Group>
        ) : null}
      </Cmdk.List>
      <div className="sp-cmdk__foot t-meta" data-testid="palette-hints">
        <span>
          Commands <Kbd shortcut="Mod+K" />
        </span>
        <span>
          Library search <Kbd shortcut="Mod+Shift+F" />
        </span>
      </div>
    </Cmdk.Dialog>
  );
}
