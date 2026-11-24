import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { create } from 'zustand';
import { Badge, Button, IconButton, InlineEdit, Select, Sheet, StatusBadge, toast } from '../../ui';
import {
  useAddCollectionMembers,
  useCollections,
  useCreateCollection,
  useImportFolder,
  useImportSources,
  usePatchSource,
} from '../../api/queries';
import type { FolderPreview, FormatPreference, ImportError, Source } from '../../api/types';
import { resolveImportPaths, skippedNotice } from '../../lib/import-paths';
import type { ImportPath } from '../../lib/import-paths';
import { fileName, formatBytes, plural, splitAuthors } from '../library/format';
import { useHostClaim } from '../library/hosts';
import { pickFiles, pickFolder, SOURCE_EXTENSIONS } from '../library/shell-adapter';
import { openEmbed } from '../embed';
import { FolderChoices, FolderSummary } from './FolderPreview';

export interface ImportSeed {
  paths?: string[];
  /** Pre-select this collection in the "Add to collection" option. */
  collectionId?: string;
}
interface ImportStore {
  seed: ImportSeed | null;
  /** Paths that arrived while the sheet was already open (a second drop). `n` counts them so each is handled once. */
  added: { n: number; paths: string[] };
  open: (s: ImportSeed) => void;
  close: () => void;
}
export const useImportStore = create<ImportStore>((set) => ({
  seed: null,
  added: { n: 0, paths: [] },
  // Opening a sheet that is already open never resets it: new paths join what is there, and a bare open (the
  // `?import=1` route action that follows a drop) changes nothing.
  open: (seed) =>
    set((s) =>
      s.seed
        ? seed.paths?.length
          ? { added: { n: s.added.n + 1, paths: seed.paths } }
          : {}
        : { seed, added: { n: 0, paths: [] } },
    ),
  close: () => set({ seed: null, added: { n: 0, paths: [] } }),
}));
/**
 * Opens the import sheet (needs an <ImportHost/> mounted), optionally with files already chosen. When the sheet is
 * already open the files are added to it.
 */
export function openImport(seed: ImportSeed = {}): void {
  useImportStore.getState().open(seed);
}

type Picked = ImportPath;
const NONE = '__none__';
const NEW = '__new__';

export function ImportSheet({
  open,
  onOpenChange,
  seed,
  added = { n: 0, paths: [] },
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  seed: ImportSeed;
  added?: { n: number; paths: string[] };
}) {
  const importFiles = useImportSources();
  const importFolder = useImportFolder();
  const patchSource = usePatchSource();
  const collections = useCollections();
  const addMembers = useAddCollectionMembers();
  const createCollection = useCreateCollection();

  const [picked, setPicked] = useState<Picked[]>([]);
  const [typed, setTyped] = useState('');
  const [phase, setPhase] = useState<'choose' | 'review'>('choose');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imported, setImported] = useState<Source[]>([]);
  const [failed, setFailed] = useState<ImportError[]>([]);
  const [target, setTarget] = useState(NONE);
  const [newName, setNewName] = useState('');
  const [embedAfter, setEmbedAfter] = useState(false);
  /** What each chosen folder holds (from its preview), and the choices that follow from it. */
  const [previews, setPreviews] = useState<Record<string, FolderPreview>>({});
  const [prefer, setPrefer] = useState<FormatPreference>('epub');
  const [authorFromFolder, setAuthorFromFolder] = useState(false);

  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const busyRef = useRef(false);
  /** Files that arrived while an import was running; they are imported when it ends. */
  const waiting = useRef<Picked[]>([]);
  const seenAdded = useRef(0);
  /** The collection created by "New collection…", so a retry after a failed step reuses it. */
  const createdCollection = useRef<string | null>(null);

  const setBusyBoth = (b: boolean) => {
    busyRef.current = b;
    setBusy(b);
  };

  /** Imports files and folders one after the other. A failure is recorded and the rest carries on. */
  const importItems = async (items: Picked[]) => {
    const got: Source[] = [];
    const bad: ImportError[] = [];
    let thrown = false;
    const fail = (path: string, e: unknown) => {
      thrown = true;
      bad.push({ path, code: 'import_failed', message: (e as Error).message || 'Import failed' });
    };
    const files = items.filter((p) => !p.folder).map((p) => p.path);
    if (files.length) {
      try {
        const out = await importFiles.mutateAsync(files);
        got.push(...out.sources);
        bad.push(...out.errors);
      } catch (e) {
        files.forEach((f) => fail(f, e));
      }
    }
    for (const folder of items.filter((p) => p.folder)) {
      try {
        const out = await importFolder.mutateAsync({
          path: folder.path,
          prefer,
          author_from_folder: authorFromFolder,
        });
        got.push(...out.sources);
        bad.push(...out.errors);
      } catch (e) {
        fail(folder.path, e);
      }
    }
    return { got, bad, thrown };
  };

  /** More files while the review is showing: import them and add them to it. */
  const importMore = async (items: Picked[]) => {
    setBusyBoth(true);
    try {
      const { got, bad } = await importItems(items);
      setImported((cur) => [...cur, ...got.filter((g) => !cur.some((c) => c.id === g.id))]);
      setFailed((cur) => [...cur, ...bad]);
    } finally {
      setBusyBoth(false);
      drain();
    }
  };
  const drain = () => {
    const next = waiting.current;
    if (next.length === 0 || phaseRef.current !== 'review') return;
    waiting.current = [];
    void importMore(next);
  };

  /** Paths from a drop, the file picker or the path box: files and folders Import takes join the list. */
  const receive = (paths: string[]) =>
    resolveImportPaths(paths, ({ accepted, skipped }) => {
      if (skipped.length > 0) toast({ tone: 'warning', ...skippedNotice(skipped) });
      if (accepted.length === 0) return;
      if (phaseRef.current === 'review' && !busyRef.current) void importMore(accepted);
      else if (phaseRef.current === 'review' || busyRef.current) waiting.current.push(...accepted);
      else addPicked(accepted);
    });

  useEffect(() => {
    if (!open) return;
    phaseRef.current = 'choose';
    busyRef.current = false;
    waiting.current = [];
    createdCollection.current = null;
    seenAdded.current = added.n;
    setPhase('choose');
    setBusy(false);
    setError(null);
    setImported([]);
    setFailed([]);
    setTyped('');
    setNewName('');
    setEmbedAfter(false);
    setPrefer('epub');
    setAuthorFromFolder(false);
    setPreviews({});
    setTarget(seed.collectionId ?? NONE);
    setPicked([]);
    receive(seed.paths ?? []);
  }, [open, seed]);

  // A second drop while the sheet is open adds to it, whatever step it is on.
  useEffect(() => {
    if (!open || added.n === seenAdded.current) return;
    seenAdded.current = added.n;
    receive(added.paths);
  }, [open, added]);

  const addPicked = (items: Picked[]) =>
    setPicked((cur) => {
      const have = new Set(cur.map((c) => c.path));
      return [...cur, ...items.filter((i) => !have.has(i.path))];
    });

  const chooseFiles = async () =>
    addPicked(
      (await pickFiles('Choose texts to import', SOURCE_EXTENSIONS)).map((path) => ({
        path,
        folder: false,
      })),
    );
  const chooseFolder = async () =>
    addPicked(
      (await pickFolder('Choose a folder to import')).map((path) => ({ path, folder: true })),
    );
  const addTyped = (e: FormEvent) => {
    e.preventDefault();
    const lines = typed
      .split(/\r?\n/)
      .map((l) => l.trim().replace(/^"|"$/g, ''))
      .filter(Boolean);
    if (lines.length === 0) return;
    receive(lines);
    setTyped('');
  };

  const run = async () => {
    if (busyRef.current) return;
    setBusyBoth(true);
    setError(null);
    try {
      const { got, bad, thrown } = await importItems(picked);
      if (got.length === 0 && thrown && bad.every((b) => b.code === 'import_failed')) {
        // Nothing reached the engine at all: stay on the list so the paths are not lost.
        setError(
          `Nothing was imported. ${bad.map((b) => `${fileName(b.path)}: ${b.message}`).join(' ')}`,
        );
        return;
      }
      phaseRef.current = 'review';
      setImported(got);
      setFailed(bad);
      setPhase('review');
    } finally {
      setBusyBoth(false);
      drain();
    }
  };

  /** An edit is saved: show the saved title and authors in the row and in its labels, not the ones it arrived with. */
  const keepEdited = (saved: Source) =>
    setImported((cur) => cur.map((c) => (c.id === saved.id ? { ...c, ...saved } : c)));

  const fresh = imported.filter((s) => !s.already_imported);
  const finish = async () => {
    if (busyRef.current) return;
    setBusyBoth(true);
    setError(null);
    try {
      const ids = imported.map((s) => s.id);
      if (target !== NONE && ids.length) {
        let id = target;
        if (target === NEW) {
          if (!createdCollection.current) {
            const c = await createCollection.mutateAsync({
              name: newName.trim() || 'New collection',
            });
            createdCollection.current = c.id;
          }
          id = createdCollection.current;
        }
        await addMembers.mutateAsync({ id, sourceIds: ids });
      }
      const later = waiting.current.map((w) => w.path);
      waiting.current = [];
      onOpenChange(false);
      // Files dropped while this was finishing get a sheet of their own.
      if (later.length) setTimeout(() => openImport({ paths: later }), 0);
      toast({
        title: `Imported ${plural(fresh.length, 'source text')}`,
        description:
          imported.length > fresh.length
            ? `${imported.length - fresh.length} were already in your library.`
            : undefined,
        tone: 'success',
      });
      if (embedAfter && ids.length) openEmbed({ subject: 'sources', sourceIds: ids });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyBoth(false);
    }
  };

  const colOptions = [
    { value: NONE, label: 'Do not add to a collection' },
    ...(collections.data ?? []).map((c) => ({ value: c.id, label: c.name })),
    { value: NEW, label: 'New collection…' },
  ];

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      dirty={phase === 'choose' && (picked.length > 0 || typed !== '' || newName !== '')}
      busy={busy}
      title={phase === 'choose' ? 'Import source texts' : 'Review imported texts'}
      description={
        phase === 'choose'
          ? 'EPUB, Word, Markdown, PDF and plain text files, or a whole folder. Files are never copied or changed.'
          : 'Fix the detected title and authors here. Changes save as you go.'
      }
      width={560}
      footer={
        <div className="lib-sheet__foot">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {phase === 'review' ? 'Close' : 'Cancel'}
          </Button>
          {phase === 'choose' ? (
            <Button
              variant="primary"
              icon="upload"
              loading={busy}
              disabledReason={
                picked.length === 0 ? 'Choose at least one file or folder' : undefined
              }
              onClick={() => void run()}
            >
              Import
            </Button>
          ) : (
            <Button variant="primary" loading={busy} onClick={() => void finish()}>
              Done
            </Button>
          )}
        </div>
      }
    >
      <div className="lib-sheet" data-testid="import-sheet">
        {phase === 'choose' ? (
          <>
            <div className="lib-bar">
              <Button
                icon="file"
                variant="secondary"
                disabledReason={
                  window.speculate
                    ? undefined
                    : 'The file picker is only in the desktop app. Type a path below.'
                }
                onClick={() => void chooseFiles()}
              >
                Choose files
              </Button>
              <Button
                icon="collections"
                variant="secondary"
                disabledReason={
                  window.speculate
                    ? undefined
                    : 'The file picker is only in the desktop app. Type a path below.'
                }
                onClick={() => void chooseFolder()}
              >
                Choose folder
              </Button>
            </div>
            <form className="lib-field" onSubmit={addTyped}>
              <label className="t-label" htmlFor="import-path">
                Or type a path
              </label>
              <div className="lib-pickrow">
                <input
                  id="import-path"
                  className="lib-input"
                  value={typed}
                  placeholder="C:\Users\you\Documents\book.epub"
                  onChange={(e) => setTyped(e.target.value)}
                />
                <Button
                  type="submit"
                  variant="secondary"
                  icon="plus"
                  disabledReason={typed.trim() ? undefined : 'Type a path first'}
                >
                  Add
                </Button>
              </div>
            </form>
            {picked.length > 0 ? (
              <ul className="lib-files" aria-label="Files to import">
                {picked.map((p) => (
                  <li key={p.path} className="lib-file">
                    <span className="lib-ellipsis" title={p.path}>
                      {fileName(p.path)}
                    </span>
                    <span className="lib-bar">
                      <Badge>{p.folder ? 'Folder' : 'File'}</Badge>
                      <IconButton
                        icon="close"
                        size="sm"
                        label={`Remove ${fileName(p.path)}`}
                        onClick={() => setPicked((cur) => cur.filter((c) => c.path !== p.path))}
                      />
                    </span>
                    <span className="lib-file__path t-meta lib-ellipsis">{p.path}</span>
                    {p.folder ? (
                      <div className="lib-file__path">
                        <FolderSummary
                          path={p.path}
                          onLoaded={(path, preview) =>
                            setPreviews((cur) => {
                              if (!preview) {
                                if (!(path in cur)) return cur;
                                const rest = { ...cur };
                                delete rest[path];
                                return rest;
                              }
                              return cur[path] === preview ? cur : { ...cur, [path]: preview };
                            })
                          }
                        />
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="t-meta">
                Nothing chosen yet. You can also drop files anywhere on the window.
              </p>
            )}
            <FolderChoices
              previews={Object.values(previews)}
              prefer={prefer}
              onPrefer={setPrefer}
              authorFromFolder={authorFromFolder}
              onAuthorFromFolder={setAuthorFromFolder}
            />
          </>
        ) : (
          <>
            {imported.length === 0 ? <p className="t-meta">No texts were imported.</p> : null}
            <ul className="lib-files" aria-label="Imported texts">
              {imported.map((s) => (
                <li key={s.id} className="lib-file" data-testid={`import-row-${s.id}`}>
                  <span className="lib-ellipsis">
                    <InlineEdit
                      key={`${s.id}-t`}
                      label={`Title of ${s.title}`}
                      value={s.title}
                      textClassName="t-14"
                      onCommit={async (v) => {
                        keepEdited(
                          await patchSource.mutateAsync({ id: s.id, fields: { title: v } }),
                        );
                      }}
                      validate={(v) => (v ? null : 'A title is needed')}
                    />
                  </span>
                  <span className="lib-bar">
                    {s.already_imported ? (
                      <StatusBadge tone="info" label="Already in library" />
                    ) : (
                      <StatusBadge tone="success" label="Imported" />
                    )}
                    <Badge>{s.format.toUpperCase()}</Badge>
                  </span>
                  <div className="lib-file__fields">
                    <InlineEdit
                      key={`${s.id}-a`}
                      label={`Authors of ${s.title}`}
                      value={s.authors.join(', ')}
                      placeholder="Add authors"
                      onCommit={async (v) => {
                        keepEdited(
                          await patchSource.mutateAsync({
                            id: s.id,
                            fields: { authors: splitAuthors(v) },
                          }),
                        );
                      }}
                    />
                    <span className="t-meta">{formatBytes(s.size_bytes)}</span>
                  </div>
                </li>
              ))}
            </ul>
            {failed.length ? (
              <div className="lib-banner lib-banner--danger" role="alert">
                <strong>{plural(failed.length, 'file')} could not be imported</strong>
                <ul className="lib-insp__list">
                  {failed.map((f) => (
                    <li key={f.path}>
                      {fileName(f.path)}: {f.message}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {imported.length > 0 ? (
              <div className="lib-sheet">
                <div className="lib-field">
                  <span className="t-label">Add to collection</span>
                  <Select
                    label="Add to collection"
                    value={target}
                    onValueChange={setTarget}
                    options={colOptions}
                  />
                  {target === NEW ? (
                    <input
                      className="lib-input"
                      aria-label="New collection name"
                      placeholder="Collection name"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                    />
                  ) : null}
                </div>
                <label className="lib-check">
                  <input
                    type="checkbox"
                    checked={embedAfter}
                    onChange={(e) => setEmbedAfter(e.target.checked)}
                  />
                  Embed these texts into a database next
                </label>
              </div>
            ) : null}
          </>
        )}
        {error ? (
          <p className="lib-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}

export function ImportHost() {
  const active = useHostClaim('import');
  const { seed, added, close } = useImportStore();
  if (!active) return null;
  return (
    <ImportSheet
      open={seed !== null}
      onOpenChange={(o) => !o && close()}
      seed={seed ?? {}}
      added={added}
    />
  );
}
