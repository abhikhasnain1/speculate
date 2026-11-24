import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Badge, Button, Sheet, toast } from '../../ui';
import { useImportDetails } from '../../api/queries';
import type { CatalogOut } from '../../api/types';
import { fileName, plural } from '../library/format';
import { pickFiles } from '../library/shell-adapter';

const CSV_EXTENSIONS = ['csv', 'tsv'];

/**
 * Import details (metadata) for sources from a CSV file. Each row is matched to sources by file path, then by
 * title and author; the matches are shown first and nothing is written until "Write details".
 */
export function ImportDetailsSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const run = useImportDetails();
  const [path, setPath] = useState('');
  const [typed, setTyped] = useState('');
  const [setNames, setSetNames] = useState(true);
  const [overwrite, setOverwrite] = useState(true);
  const [result, setResult] = useState<CatalogOut | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  // The newest preview wins: a slow answer for an old file or option must not replace a newer one.
  const latest = useRef(0);

  useEffect(() => {
    if (!open) return;
    setPath('');
    setTyped('');
    setSetNames(true);
    setOverwrite(true);
    setResult(null);
    setError(null);
    setBusy(false);
    busyRef.current = false;
    latest.current += 1;
  }, [open]);

  const preview = async (file: string, names: boolean, over: boolean) => {
    const ticket = ++latest.current;
    setError(null);
    setResult(null);
    setBusy(true);
    busyRef.current = true;
    try {
      const out = await run.mutateAsync({ path: file, set_names: names, overwrite: over });
      if (ticket === latest.current) setResult(out);
    } catch (e) {
      if (ticket === latest.current) setError((e as Error).message);
    } finally {
      if (ticket === latest.current) {
        setBusy(false);
        busyRef.current = false;
      }
    }
  };
  const choose = (file: string) => {
    setPath(file);
    void preview(file, setNames, overwrite);
  };
  const addTyped = (e: FormEvent) => {
    e.preventDefault();
    const file = typed.trim().replace(/^"|"$/g, '');
    if (file) choose(file);
  };

  const write = async () => {
    if (busyRef.current || !path) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const out = await run.mutateAsync({
        path,
        apply: true,
        set_names: setNames,
        overwrite,
      });
      toast({
        title: `Updated ${plural(out.updated_sources, 'source text')}`,
        description: `${plural(out.matched_rows, 'row')} matched from ${fileName(path)}.`,
        tone: 'success',
      });
      onOpenChange(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const unmatched = result?.unmatched ?? [];
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="Import details from CSV"
      description="Fill in decade, gender, country and other details for many sources at once."
      width={560}
      footer={
        <div className="lib-sheet__foot">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            icon="check"
            loading={busy && result !== null}
            disabledReason={
              !result
                ? 'Choose a CSV file first'
                : result.matched_rows === 0
                  ? 'No row matched a source'
                  : undefined
            }
            onClick={() => void write()}
          >
            Write details
          </Button>
        </div>
      }
    >
      <div className="lib-sheet" data-testid="import-details-sheet">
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
              void pickFiles('Choose a CSV file', CSV_EXTENSIONS, false).then((p) => {
                if (p[0]) choose(p[0]);
              })
            }
          >
            Choose CSV file
          </Button>
        </div>
        <form className="lib-field" onSubmit={addTyped}>
          <label className="t-label" htmlFor="details-path">
            Or type a path
          </label>
          <div className="lib-pickrow">
            <input
              id="details-path"
              className="lib-input"
              value={typed}
              placeholder="C:\Users\you\Documents\catalog.csv"
              onChange={(e) => setTyped(e.target.value)}
            />
            <Button
              type="submit"
              variant="secondary"
              disabledReason={typed.trim() ? undefined : 'Type a path first'}
            >
              Read
            </Button>
          </div>
        </form>
        <p className="t-meta">
          Rows are matched to sources by file path (a column such as epub or txt, relative to
          wherever your folder lives), then by title and author. Every other column becomes a detail
          on the matching sources.
        </p>

        {busy && !result ? (
          <p className="t-meta" role="status">
            Reading {fileName(path)}…
          </p>
        ) : null}

        {result ? (
          <div className="lib-sheet" data-testid="import-details-preview">
            <div className="lib-catalog__summary" role="status">
              <strong>
                {plural(result.matched_rows, 'row')} of {result.rows.toLocaleString('en-US')}{' '}
                matched
                {` ${plural(result.matched_sources, 'source text')}`}
              </strong>
              <span className="t-meta">
                {result.sources_changed === 0
                  ? 'Nothing would change.'
                  : `${plural(result.sources_changed, 'source text')} would change.`}{' '}
                Details: {result.detail_columns.join(', ') || 'none'}.
              </span>
            </div>
            <label className="lib-check">
              <input
                type="checkbox"
                checked={setNames}
                onChange={(e) => {
                  setSetNames(e.target.checked);
                  void preview(path, e.target.checked, overwrite);
                }}
              />
              Also set each title and author from the file
            </label>
            <label className="lib-check">
              <input
                type="checkbox"
                checked={overwrite}
                onChange={(e) => {
                  setOverwrite(e.target.checked);
                  void preview(path, setNames, e.target.checked);
                }}
              />
              Replace details that already have a value
            </label>
            {result.matches.length > 0 ? (
              <ul className="lib-files" aria-label="Matches">
                {result.matches.slice(0, 5).map((m) => (
                  <li key={m.row} className="lib-file">
                    <span className="lib-ellipsis">
                      {m.title || m.sources[0]?.title}
                      {m.author ? ` · ${m.author}` : ''}
                    </span>
                    <Badge
                      title={`Matched by ${m.by === 'path' ? 'file path' : 'title and author'}`}
                    >
                      {m.by === 'path' ? 'Path' : 'Title'} · {plural(m.sources.length, 'source')}
                    </Badge>
                    <span className="lib-file__path t-meta lib-ellipsis">
                      {Object.entries(m.fields)
                        .slice(0, 6)
                        .map(([k, v]) => `${k}: ${v}`)
                        .join(' · ')}
                    </span>
                  </li>
                ))}
                {result.matches.length > 5 ? (
                  <li className="t-meta">and {result.matches.length - 5} more rows</li>
                ) : null}
              </ul>
            ) : null}
            {unmatched.length > 0 ? (
              <div className="lib-banner" role="status" data-testid="import-details-unmatched">
                <strong>{plural(unmatched.length, 'row')} matched no source</strong>
                <ul className="lib-insp__list">
                  {unmatched.slice(0, 8).map((u) => (
                    <li key={u.row}>
                      Row {u.row}: {u.title || 'no title'}
                      {u.author ? ` · ${u.author}` : ''}
                    </li>
                  ))}
                  {unmatched.length > 8 ? <li>and {unmatched.length - 8} more</li> : null}
                </ul>
                <p>Import the missing files first, then run this again.</p>
              </div>
            ) : null}
          </div>
        ) : null}
        {error ? (
          <p className="lib-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}
