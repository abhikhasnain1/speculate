import { useMemo, useState } from 'react';
import {
  Badge,
  Button,
  EmptyState,
  FormatBar,
  IconButton,
  InlineEdit,
  LibraryView,
  PageHeader,
  RichTextEditor,
  StatusBadge,
  SwatchPicker,
  Tag,
  createFormatExtensions,
  formatEditorProps,
  toast,
  toastUndo,
  useEditor,
} from '../ui';
import type { HeaderSpec, IconName, LibraryItem, MenuAction } from '../ui';
import { Pair, Row, Section } from './kit-parts';

interface Text extends LibraryItem {
  author: string;
  words: number;
  status: 'ready' | 'embedding' | 'failed';
  kind: 'EPUB' | 'TXT' | 'PDF';
  tags: string[];
}

const AUTHORS = [
  'Ursula K. Le Guin',
  'Octavia E. Butler',
  'Stanisław Lem',
  'Samuel R. Delany',
  'Ted Chiang',
  'N. K. Jemisin',
  'Ann Leckie',
  'Italo Calvino',
];
const TITLES = [
  'The Dispossessed',
  'Parable of the Sower',
  'Solaris',
  'Dhalgren',
  'Exhalation',
  'The Fifth Season',
  'Ancillary Justice',
  'Invisible Cities',
  'The Lathe of Heaven',
  'Kindred',
  'His Master’s Voice',
  'Babel-17',
];
const ICONS: IconName[] = ['sources', 'texts', 'file'];

function makeTexts(n: number): Text[] {
  return Array.from({ length: n }, (_, i) => {
    const status = (['ready', 'ready', 'ready', 'embedding', 'failed'] as const)[
      i % 5
    ] as Text['status'];
    const kind = (['EPUB', 'TXT', 'PDF'] as const)[i % 3] as Text['kind'];
    return {
      id: `t-${i}`,
      title: `${TITLES[i % TITLES.length]}${i >= TITLES.length ? ` ${Math.floor(i / TITLES.length) + 1}` : ''}`,
      subtitle: AUTHORS[i % AUTHORS.length],
      author: AUTHORS[i % AUTHORS.length] as string,
      words: 40000 + ((i * 7919) % 90000),
      status,
      kind,
      tags: i % 2 ? ['space opera'] : ['dystopia', 'noir'],
      leading: ICONS[i % ICONS.length],
      meta: `${(40 + ((i * 7919) % 90)).toLocaleString()}k words`,
      badges: (
        <>
          {status === 'ready' ? <StatusBadge tone="success" label="Ready" /> : null}
          {status === 'embedding' ? <StatusBadge tone="info" label="Embedding" busy /> : null}
          {status === 'failed' ? <StatusBadge tone="danger" label="Failed" /> : null}
          <Badge>{kind}</Badge>
        </>
      ),
      primaryAction:
        status === 'ready'
          ? {
              label: 'Open',
              icon: 'arrow-right',
              onClick: () => toast({ title: `Opening ${TITLES[i % TITLES.length]}` }),
            }
          : undefined,
    } satisfies Text;
  });
}

const ACTIONS: MenuAction[] = [
  { id: 'open', label: 'Open', icon: 'arrow-right', shortcut: 'Enter' },
  { id: 'rename', label: 'Rename', icon: 'edit', shortcut: 'F2' },
  { id: 'tag', label: 'Edit tags', icon: 'tag' },
  { id: 'export', label: 'Export', icon: 'upload' },
  { id: 'delete', label: 'Delete', icon: 'trash', shortcut: 'Del', danger: true },
];

function LibraryDemo() {
  const [all, setAll] = useState(() => makeTexts(60));
  const [view, setView] = useState<'list' | 'grid'>('list');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('title');
  const [dir, setDir] = useState<'asc' | 'desc'>('asc');
  const [only, setOnly] = useState<'ready' | null>(null);
  const [state, setState] = useState<'ready' | 'loading' | 'error'>('ready');

  const items = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = all.filter(
      (t) =>
        (!needle ||
          t.title.toLowerCase().includes(needle) ||
          t.author.toLowerCase().includes(needle)) &&
        (!only || t.status === only),
    );
    const key = (t: Text) =>
      sort === 'author' ? t.author : sort === 'words' ? String(t.words).padStart(8, '0') : t.title;
    return [...list].sort((a, b) => key(a).localeCompare(key(b)) * (dir === 'asc' ? 1 : -1));
  }, [all, q, only, sort, dir]);

  const header: HeaderSpec = {
    title: 'Sources',
    subtitle: `${items.length} of ${all.length} texts`,
    search: { value: q, onChange: setQ, placeholder: 'Search sources' },
    filters: [
      {
        id: 'ready',
        label: 'Ready',
        active: only === 'ready',
        onToggle: () => setOnly(only ? null : 'ready'),
      },
    ],
    view: { value: view, onChange: setView },
    sort: {
      value: sort,
      direction: dir,
      options: [
        { value: 'title', label: 'Title' },
        { value: 'author', label: 'Author' },
        { value: 'words', label: 'Length' },
      ],
      onChange: (v, d) => (setSort(v), setDir(d)),
    },
    primary: {
      label: 'Import',
      icon: 'upload',
      onClick: () => toast({ title: 'Choose files to import' }),
      shortcut: 'Mod+I',
    },
  };

  const remove = (ids: readonly string[]) => {
    const gone = all.filter((t) => ids.includes(t.id));
    setAll((a) => a.filter((t) => !ids.includes(t.id)));
    toastUndo(`Moved ${gone.length} ${gone.length === 1 ? 'text' : 'texts'} to Trash`, () =>
      setAll((a) => [...a, ...gone]),
    );
  };

  return (
    <div className="kit-frame">
      <div className="kit-frame__tools">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => (setState('loading'), setTimeout(() => setState('ready'), 1400))}
        >
          Preview loading
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setState('error')}>
          Preview error
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setAll([])}>
          Preview empty
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => (setAll(makeTexts(60)), setState('ready'))}
        >
          Reset
        </Button>
      </div>
      <div className="kit-frame__stage">
        <LibraryView<Text>
          label="Source texts"
          items={items}
          view={view}
          state={state}
          errorMessage="The engine did not answer."
          onRetry={() => setState('ready')}
          splitId="kit-library"
          header={<PageHeader spec={header} />}
          empty={
            <EmptyState
              illustration="pages"
              title="No sources yet"
              description="Import an EPUB or plain text to start a library. You can also drop files anywhere in this window."
              actions={
                <Button variant="primary" icon="upload" onClick={() => setAll(makeTexts(12))}>
                  Import
                </Button>
              }
            />
          }
          getActions={(item, group) =>
            ACTIONS.map((a) =>
              a.id === 'rename' && group.length > 1
                ? { ...a, disabledReason: 'Rename one text at a time' }
                : a,
            )
          }
          onAction={(id, group) => {
            if (id === 'delete') remove(group.map((g) => g.id));
            else if (id !== 'rename')
              toast({
                title: `${id[0]?.toUpperCase()}${id.slice(1)}: ${group.length} ${group.length === 1 ? 'text' : 'texts'}`,
              });
          }}
          onOpen={(t) => toast({ title: `Opened ${t.title}` })}
          renderInspector={(sel) => (
            <Inspector
              sel={sel}
              onRename={(id, title) =>
                setAll((a) => a.map((t) => (t.id === id ? { ...t, title } : t)))
              }
            />
          )}
        />
      </div>
    </div>
  );
}

function Inspector({
  sel,
  onRename,
}: {
  sel: readonly Text[];
  onRename: (id: string, title: string) => void;
}) {
  if (!sel.length) {
    return (
      <EmptyState
        compact
        illustration="search"
        title="Select a text"
        description="Click a row to see its details here. Double-click to open it."
      />
    );
  }
  if (sel.length > 1) {
    return (
      <EmptyState
        compact
        illustration="tray"
        title={`${sel.length} texts selected`}
        description="Use the bar at the bottom for bulk actions."
      />
    );
  }
  const t = sel[0] as Text;
  return (
    <div className="kit-inspector">
      <span className="t-label">Source text</span>
      <InlineEdit
        label="Title"
        value={t.title}
        textClassName="t-title"
        onCommit={(v) => onRename(t.id, v)}
      />
      <InlineEdit label="Author" value={t.author} onCommit={() => undefined} />
      <dl className="kit-facts">
        <div>
          <dt>Format</dt>
          <dd>{t.kind}</dd>
        </div>
        <div>
          <dt>Length</dt>
          <dd>{t.words.toLocaleString()} words</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>{t.status}</dd>
        </div>
      </dl>
      <div className="kit-inspector__tags">
        {t.tags.map((tag, i) => (
          <Tag
            key={tag}
            tag={{ id: tag, label: tag, color: i ? 'blue' : 'fluorescent_pink' }}
            onRemove={() => undefined}
          />
        ))}
      </div>
      <div className="kit-inspector__actions">
        <Button variant="primary" icon="arrow-right">
          Open
        </Button>
        <IconButton icon="more" label="More actions" variant="secondary" />
      </div>
    </div>
  );
}

export function LibrarySection() {
  return (
    <Section
      id="library"
      eyebrow="09 Patterns"
      title="The library"
      blurb="Dense 52 px rows, one primary action, everything else in the ⋯ menu. Click selects, Ctrl and Shift extend it, Ctrl+A takes all of it, and a floating bar appears. Try it: arrows, Enter, F2, Delete, right-click."
    >
      <Pair label="Library view" stack>
        <LibraryDemo />
      </Pair>
    </Section>
  );
}

const SAMPLE = `<h2>Orbit of a small poem</h2><p>The ship’s library kept every poem the colony had ever sung, and the <strong>long nights</strong> made scholars of the engineers.</p><p>They read in the <mark style="background-color: #ffe800">low amber light</mark>, and the words moved like <em>weather</em> across the page.</p><blockquote><p>All the stars are listening.</p></blockquote>`;

function StudioDemo() {
  const editor = useEditor({
    extensions: createFormatExtensions(),
    content: SAMPLE,
    immediatelyRender: true,
    editorProps: formatEditorProps('Poem'),
  });
  const [colour, setColour] = useState('#ff48b0');
  const [recent, setRecent] = useState<string[]>(['#0078bf', '#ffe800', '#00a95c']);
  return (
    <div className="kit-studio">
      <div className="kit-studio__sheet">
        <FormatBar
          editor={editor}
          className="sp-format--floating kit-studio__bar"
          features={{ lists: true }}
          recentColors={recent}
          onColorUsed={(c) => setRecent((r) => [c, ...r.filter((x) => x !== c)].slice(0, 8))}
        />
        <RichTextEditor editor={editor} />
      </div>
      <aside className="kit-studio__aside" aria-label="Colour picker demo">
        <span className="t-label">Swatch picker</span>
        <SwatchPicker value={colour} onChange={setColour} recent={recent} />
      </aside>
    </div>
  );
}

export function StudioSection() {
  return (
    <Section
      id="studio"
      eyebrow="10 Patterns"
      title="The studio"
      blurb="Paper canvas, floating palette. The same TipTap-bound format bar serves Compose and Zines: select text and try Ctrl+B, Ctrl+Shift+E, Ctrl+] or the colour popovers. Resize the window and the secondary controls fold into an overflow."
    >
      <Pair label="Studio" stack>
        <StudioDemo />
      </Pair>
      <div className="kit-subhead">Page header, studio variant</div>
      <Pair label="Studio header" stack>
        <PageHeader
          studio
          spec={{
            title: 'Dune, chapter 1',
            subtitle: 'Compose · autosaved just now',
            primary: {
              label: 'Apply effect',
              icon: 'sparkles',
              onClick: () => toast({ title: 'Effect applied' }),
            },
          }}
        />
        <Row>
          <span className="t-meta">
            One header for every screen: title and one-line subtitle, search, filter chips, view and
            sort, primary action.
          </span>
        </Row>
      </Pair>
    </Section>
  );
}
