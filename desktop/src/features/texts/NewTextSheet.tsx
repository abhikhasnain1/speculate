import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { create } from 'zustand';
import { Badge, Button, IconButton, Segmented, Sheet, toast } from '../../ui';
import { useCreateText, useImportTextsFolder } from '../../api/queries';
import type { TextsFolderOut } from '../../api/types';
import { fileName, plural, splitAuthors } from '../library/format';
import { pickFiles, pickFolder, TEXT_EXTENSIONS } from '../library/shell-adapter';
import { useHostClaim } from '../library/hosts';

interface Seed {
  paths?: string[];
}
interface Store {
  seed: Seed | null;
  open: (s: Seed) => void;
  close: () => void;
}
export const useNewTextStore = create<Store>((set) => ({
  seed: null,
  open: (seed) => set({ seed }),
  close: () => set({ seed: null }),
}));

type Mode = 'paste' | 'file' | 'folder';

/** New editable text: paste or type it, or start from files (TXT, Markdown, Word, EPUB, PDF) or a whole folder. */
export function NewTextSheet() {
  const active = useHostClaim('new-text');
  const { seed, close } = useNewTextStore();
  const create = useCreateText();
  const importFolder = useImportTextsFolder();
  const [mode, setMode] = useState<Mode>('paste');
  const [title, setTitle] = useState('');
  const [authors, setAuthors] = useState('');
  const [body, setBody] = useState('');
  const [paths, setPaths] = useState<string[]>([]);
  const [typed, setTyped] = useState('');
  const [folder, setFolder] = useState('');
  const [typedFolder, setTypedFolder] = useState('');
  const [preview, setPreview] = useState<TextsFolderOut | null>(null);
  const [outcome, setOutcome] = useState<TextsFolderOut | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const latest = useRef(0);
  const titleRef = useRef<HTMLInputElement>(null);
  const open = seed !== null;

  useEffect(() => {
    if (!open) return;
    setTitle('');
    setAuthors('');
    setBody('');
    setTyped('');
    setFolder('');
    setTypedFolder('');
    setPreview(null);
    setOutcome(null);
    setError(null);
    busyRef.current = false;
    setBusy(false);
    latest.current += 1;
    setPaths(seed?.paths ?? []);
    setMode(seed?.paths?.length ? 'file' : 'paste');
  }, [open, seed]);

  if (!active) return null;

  const guard = async (work: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const createPasted = async (another: boolean) => {
    const t = await create.mutateAsync({
      title: title.trim() || 'Untitled',
      authors: splitAuthors(authors),
      text: body,
    });
    toast({ title: `Created “${t.title}”`, tone: 'success' });
    if (another) {
      setTitle('');
      setAuthors('');
      setBody('');
      titleRef.current?.focus();
    } else close();
  };

  const createFromFiles = async () => {
    const failed: string[] = [];
    let made = 0;
    for (const p of paths) {
      try {
        await create.mutateAsync({ path: p });
        made += 1;
      } catch (e) {
        failed.push(`${fileName(p)} (${(e as Error).message})`);
      }
    }
    if (made) toast({ title: `Created ${plural(made, 'text')}`, tone: 'success' });
    if (failed.length) {
      setError(`Could not import: ${failed.join(', ')}`);
      if (!made) return;
    }
    if (!failed.length) close();
  };

  const readFolder = (path: string) => {
    setFolder(path);
    setPreview(null);
    setOutcome(null);
    const ticket = ++latest.current;
    void guard(async () => {
      const out = await importFolder.mutateAsync({ path, preview: true });
      if (ticket === latest.current) setPreview(out);
    });
  };

  const createFromFolder = async () => {
    const out = await importFolder.mutateAsync({ path: folder });
    setOutcome(out);
    toast({
      title: `Added ${plural(out.texts.length, 'text')}`,
      description: [
        out.already_imported.length ? `${out.already_imported.length} were already here` : '',
        out.skipped.length ? `${out.skipped.length} skipped` : '',
        out.errors.length ? `${out.errors.length} failed` : '',
      ]
        .filter(Boolean)
        .join(', '),
      tone: out.errors.length ? 'warning' : 'success',
    });
  };

  const submit = (another = false) =>
    guard(async () => {
      if (mode === 'paste') await createPasted(another);
      else if (mode === 'file') await createFromFiles();
      else await createFromFolder();
    });

  const addTyped = (e: FormEvent) => {
    e.preventDefault();
    const p = typed.trim().replace(/^"|"$/g, '');
    if (p && !paths.includes(p)) setPaths([...paths, p]);
    setTyped('');
  };
  const addTypedFolder = (e: FormEvent) => {
    e.preventDefault();
    const p = typedFolder.trim().replace(/^"|"$/g, '');
    if (p) readFolder(p);
  };

  const finished = outcome !== null;
  const toAdd = preview?.would_add.length ?? 0;
  const folderReason =
    mode !== 'folder'
      ? undefined
      : !folder
        ? 'Choose a folder'
        : !preview
          ? 'Reading the folder…'
          : toAdd === 0
            ? 'There is nothing new to add'
            : undefined;

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => !o && close()}
      dirty={title !== '' || authors !== '' || body !== '' || paths.length > 0 || typed !== ''}
      busy={busy}
      title="New text"
      description="Texts are what you compose on. The original stays as you entered it."
      width={540}
      footer={
        <div className="lib-sheet__foot">
          <Button variant="ghost" onClick={close}>
            {finished ? 'Close' : 'Cancel'}
          </Button>
          {mode === 'paste' ? (
            <Button
              variant="secondary"
              loading={busy}
              disabledReason={body.trim() ? undefined : 'Type or paste some text first'}
              onClick={() => void submit(true)}
            >
              Create and add another
            </Button>
          ) : null}
          {finished ? null : (
            <Button
              variant="primary"
              loading={busy}
              disabledReason={
                mode === 'file' && paths.length === 0 ? 'Choose at least one file' : folderReason
              }
              onClick={() => void submit()}
            >
              {mode === 'folder' && toAdd > 0 ? `Create ${plural(toAdd, 'text')}` : 'Create'}
            </Button>
          )}
        </div>
      }
    >
      <div className="lib-sheet" data-testid="new-text-sheet">
        <Segmented
          label="How to start"
          value={mode}
          onValueChange={(m) => {
            setMode(m);
            setError(null);
          }}
          options={[
            { value: 'paste', label: 'Paste or type' },
            { value: 'file', label: 'From files' },
            { value: 'folder', label: 'From folder' },
          ]}
        />
        {mode === 'paste' ? (
          <>
            <div className="lib-field">
              <label className="t-label" htmlFor="nt-title">
                Title
              </label>
              <input
                id="nt-title"
                ref={titleRef}
                className="lib-input lib-input--lg"
                value={title}
                placeholder="Untitled"
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
            <div className="lib-field">
              <label className="t-label" htmlFor="nt-authors">
                Authors
              </label>
              <input
                id="nt-authors"
                className="lib-input"
                value={authors}
                placeholder="Names separated by commas"
                onChange={(e) => setAuthors(e.target.value)}
              />
            </div>
            <div className="lib-field">
              <label className="t-label" htmlFor="nt-body">
                Text
              </label>
              <textarea
                id="nt-body"
                className="lib-input"
                rows={10}
                value={body}
                placeholder="Paste or type the text here. Leave empty to start a blank text."
                onChange={(e) => setBody(e.target.value)}
              />
            </div>
          </>
        ) : mode === 'file' ? (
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
                onClick={() =>
                  void pickFiles('Choose texts', TEXT_EXTENSIONS).then((p) =>
                    setPaths((cur) => [...cur, ...p.filter((x) => !cur.includes(x))]),
                  )
                }
              >
                Choose files
              </Button>
            </div>
            <form className="lib-field" onSubmit={addTyped}>
              <label className="t-label" htmlFor="nt-path">
                Or type a path
              </label>
              <div className="lib-pickrow">
                <input
                  id="nt-path"
                  className="lib-input"
                  value={typed}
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
            <p className="t-meta">
              TXT, Markdown and Word files work best. A Markdown file&apos;s first heading is its title
              and an italic line under it is the poet.
            </p>
            <ul className="lib-files" aria-label="Files">
              {paths.map((p) => (
                <li key={p} className="lib-file">
                  <span className="lib-ellipsis" title={p}>
                    {fileName(p)}
                  </span>
                  <span className="lib-bar">
                    <Badge>{(p.split('.').pop() ?? '').toUpperCase()}</Badge>
                    <IconButton
                      icon="close"
                      size="sm"
                      label={`Remove ${fileName(p)}`}
                      onClick={() => setPaths(paths.filter((x) => x !== p))}
                    />
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <div className="lib-bar">
              <Button
                icon="collections"
                variant="secondary"
                disabledReason={
                  window.speculate
                    ? undefined
                    : 'The file picker is only in the desktop app. Type a path below.'
                }
                onClick={() =>
                  void pickFolder('Choose a folder of texts').then((p) => {
                    if (p[0]) readFolder(p[0]);
                  })
                }
              >
                Choose folder
              </Button>
            </div>
            <form className="lib-field" onSubmit={addTypedFolder}>
              <label className="t-label" htmlFor="nt-folder">
                Or type a folder path
              </label>
              <div className="lib-pickrow">
                <input
                  id="nt-folder"
                  className="lib-input"
                  value={typedFolder}
                  placeholder="C:\Users\you\Documents\poems"
                  onChange={(e) => setTypedFolder(e.target.value)}
                />
                <Button
                  type="submit"
                  variant="secondary"
                  disabledReason={typedFolder.trim() ? undefined : 'Type a folder path first'}
                >
                  Read
                </Button>
              </div>
            </form>
            <p className="t-meta">
              Every TXT, Markdown and Word file in the folder and its subfolders becomes one text. Files
              already added from here are skipped.
            </p>
            {folder && busy && !preview && !outcome ? (
              <p className="t-meta" role="status">
                Reading {fileName(folder)}…
              </p>
            ) : null}
            {preview && !outcome ? <FolderPreviewList out={preview} /> : null}
            {outcome ? <FolderOutcome out={outcome} /> : null}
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

function FolderPreviewList({ out }: { out: TextsFolderOut }) {
  return (
    <div className="lib-sheet" data-testid="texts-folder-preview">
      <div className="lib-catalog__summary" role="status">
        <strong>
          {plural(out.found, 'file')} found: {out.would_add.length} to add
        </strong>
        <span className="t-meta">
          {out.already_imported.length > 0 ? `${out.already_imported.length} already added. ` : ''}
          {out.skipped.length > 0 ? `${out.skipped.length} skipped (not TXT, Markdown or Word). ` : ''}
          {out.errors.length > 0 ? `${out.errors.length} cannot be read.` : ''}
        </span>
      </div>
      {out.would_add.length > 0 ? (
        <ul className="lib-files" aria-label="Texts to add">
          {out.would_add.slice(0, 6).map((w) => (
            <li key={w.path} className="lib-file">
              <span className="lib-ellipsis">{w.title ?? fileName(w.path)}</span>
              <Badge>{w.authors.join(', ') || 'No poet'}</Badge>
            </li>
          ))}
          {out.would_add.length > 6 ? (
            <li className="t-meta">and {out.would_add.length - 6} more</li>
          ) : null}
        </ul>
      ) : null}
      {out.errors.length > 0 ? <ProblemList items={out.errors} title="Cannot be read" /> : null}
    </div>
  );
}

function FolderOutcome({ out }: { out: TextsFolderOut }) {
  return (
    <div className="lib-sheet" data-testid="texts-folder-outcome">
      <div className="lib-catalog__summary" role="status">
        <strong>Added {plural(out.texts.length, 'text')}</strong>
        <span className="t-meta">
          {out.already_imported.length > 0
            ? `${out.already_imported.length} were already here. `
            : ''}
          {out.skipped.length > 0 ? `${out.skipped.length} skipped. ` : ''}
          {out.errors.length > 0 ? `${out.errors.length} failed.` : ''}
        </span>
      </div>
      {out.errors.length > 0 ? <ProblemList items={out.errors} title="Failed" /> : null}
    </div>
  );
}

function ProblemList({
  items,
  title,
}: {
  items: { path: string; message: string }[];
  title: string;
}) {
  return (
    <div className="lib-banner lib-banner--danger" role="alert">
      <strong>
        {title}: {plural(items.length, 'file')}
      </strong>
      <ul className="lib-insp__list">
        {items.slice(0, 8).map((f) => (
          <li key={f.path}>
            {fileName(f.path)}: {f.message}
          </li>
        ))}
        {items.length > 8 ? <li>and {items.length - 8} more</li> : null}
      </ul>
    </div>
  );
}
