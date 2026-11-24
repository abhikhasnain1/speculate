# Shell (S3)

App frame, title bar and app menu, command palette, search, jobs, toasts, shortcuts, window title, themes. Owner: S3.
Feature screens import everything from `../../shell` (the `index.ts` barrel). The API below is stable.

## 1. Wrap every screen in `<ScreenFrame>`

```tsx
import { ScreenFrame, useActiveProject } from '../../shell';

export default function Texts({ params }: { params: Record<string, string> }) {
  const { project } = useActiveProject();
  return (
    <ScreenFrame
      header={{ title: 'Texts', subtitle: '…', search: {…}, primary: { label: 'Import', onClick } }}
      commands={[{ id: 'texts.new', title: 'New text', section: 'Write', shortcut: 'Mod+N', run: () => {…} }]}
      studio={false}            // true for Compose / Zine studio
      documentName="My poem"    // optional, window title; defaults to header.title
    >
      <LibraryView … />          {/* do not render your own PageHeader */}
    </ScreenFrame>
  );
}
```

- `header` is the `HeaderSpec` from `src/ui/contract.ts`; ScreenFrame renders the single shared `PageHeader`.
- `studio` makes the rail hideable (Ctrl+\) and enables Focus mode (`useFocusMode()` returns `[focus, setFocus]`;
  while focus is on, the rail and header are hidden). Screens may add a Focus button that calls `setFocus`.
- `commands` registers for the screen's lifetime (same as `useCommands(cmds)`, which you can also call anywhere).
  A command is a `Command` (`src/ui/contract.ts`). `shortcut` both binds the key and appears in the shortcut sheet.
  Chords with `Mod` work everywhere; bare keys (e.g. `?`) are ignored while typing in a field. Re-using an id
  replaces the shell's command with that id. Use `when` to hide and `disabledReason` to show disabled with a reason.
- ScreenFrame renders `.sp-screen` (flex column, fills the area to the right of the rail) with the content in
  `.sp-screen__body` (flex: 1, min-height 0, scrolls its own content). Do not set `height: 100vh`.

## 2. Active project: `useActiveProject()`

```ts
const { project, projectId, setProjectId, itemIds, includes, filter } = useActiveProject();
const visible = filter(sources, 'source', (s) => s.id); // identity when no project is active
```

`project` is `Project | null` (null = "All of my library"). `itemIds(kind)` is the set of that kind's ids in the project
(trashed and missing items excluded). Library screens must show the removable chip "In project ▸ {project.name}" when
`project` is set (its remove handler is `setProjectId(null)`) and apply `filter`. The id is persisted.
"Make active" on the Projects screen is `setProjectId(id)`.

## 3. Shell events (drops and file opens)

`useShellEvent('import-files', (paths) => …)`. The shell emits it when files are dropped on the window or opened with
the app, after navigating to `/sources?import=1`. Events fired while nobody listens are queued and delivered to the
first subscriber, so Sources can open its Import sheet with `paths` even if it mounted after the drop. `'add-images'`
is emitted instead when the drop lands on the zine studio (`studio` screens on the `zine` route).

## 4. Jobs

`trackJob(jobId)` adds a job id returned by the API to the jobs indicator (rail ring and Jobs sheet). Running embedding
jobs found on databases (`latest_job`) are shown without any call. `useJobs()` returns `{ jobs, active }`.

## 5. Other exports

- `toast(...)`: use `toast`/`toastUndo` from `../../ui`; the shell mounts the one `<Toaster/>`, at the top centre of the content area (the shell sets `--sp-rail-w`). Narrow windows: the sidebar toggle opens it as an overlay (`shellStore.railOverlay`). The first-run intro (`prefs.firstRun`) ends on import or "Skip the intro" and reopens from the palette or Settings, About.
- `prefsStore`/`usePrefs(selector)`: persisted preferences (theme, zoom, rail state, sound, active project, last route).
- `openPalette('all' | 'search')`, `shellStore` (transient state), `emitShellEvent`.
- Route `/search?q=` is the global search page (rendered by the shell; not in the route table).
- Window title is `<document> — <space> · Speculate`, set by the shell from `documentName`/the route.

## 6. Files

`Shell.tsx` layout + overlays; `Rail.tsx`; `TitleBar.tsx` + `appMenu.ts`; `CommandPalette.tsx`; `SearchPage.tsx`;
`JobsSheet.tsx`/`jobs.ts`; `ShortcutSheet.tsx`; `DropOverlay.tsx`; `EngineBanner.tsx`; `sound.ts`; `api.ts`
(search/recents calls the shared client lacks; mock in `src/mock/ext/shell.ts`).

## 7. Query-string conventions the shell navigates with (screens should honour them)

| URL                          | Meaning                                                                                     | Owner    |
| ---------------------------- | ------------------------------------------------------------------------------------------- | -------- |
| `/sources?import=1`          | Open the Import sheet (paths arrive via `useShellEvent('import-files', …)`)                 | Sources  |
| `/texts?new=1`               | New text                                                                                    | Texts    |
| `/projects?new=1`            | New project                                                                                 | Projects |
| `/zines?new=1`               | New zine                                                                                    | Zines    |
| `/sources?open=<id>` etc.    | Select and reveal an item (search results, Welcome recents: sources, collections, projects) | each     |
| `/compose/<id>?variant=<id>` | Open a text on a variant                                                                    | Compose  |

Entity routing for search and recents lives in `routeFor` (`api.ts`). Opening an item from a screen should call
`POST /v2/recents` (`useRecordRecent` in `api.ts`) so it shows under Continue and in the palette.

## 8. Persistence

`prefsStore` persists to `localStorage` key `speculate.prefs.v1` (theme, zoom, reduced motion, rail state, sound,
active project id, last route, last Compose path, first-run flag, recent command ids). The theme is also pushed to
Electron (`setThemeSource`) so `prefers-color-scheme` follows it; zoom goes through `setZoomFactor`.

## 9. Each space keeps its place

Moving between spaces (rail, Ctrl+1 to 9, the palette's "Go to ...") returns to the last route the person had in that
space: `prefs.spaceRoutes` (rail item id -> route), recorded by the shell on every navigation (`spaces.ts`), without the
one-shot parameters (`import`, `new`, `export`, `addVariant`, `open`, `focus`). When the route points at a text, zine,
database, Wiki article or collection that no longer exists, the space opens at its home (`useSpaceNavigation`). Clicking
the item of the space you are in goes to that space's home.

What the route cannot hold is remembered for the session, per screen: library lists pass `stateKey` to `LibraryView`
(selection and scroll position), `useListControls` keeps search, sort and direction, `useSessionState(key, initial)`
(`src/lib/sessionState.ts`) keeps any other filter, and the zine studio remembers the page each zine was left on. All
of it is forgotten when a backup replaces the library (`resetAfterRestore`). A new screen with a search box, a filter
or a selection should use these instead of plain `useState`.
