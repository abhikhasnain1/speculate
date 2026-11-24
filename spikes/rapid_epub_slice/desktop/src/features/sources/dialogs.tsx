import { useEffect, useRef, useState } from 'react';
import { Button, ConfirmDialog, Dialog, Select, toast } from '../../ui';
import {
  useAddCollectionMembers,
  useCollections,
  useCreateCollection,
  useRelinkSource,
} from '../../api/queries';
import type { Source } from '../../api/types';
import { ApiError } from '../../api/client';
import { useBusyGuard } from '../library/common';
import { fileName, plural } from '../library/format';
import { pickFiles, SOURCE_EXTENSIONS } from '../library/shell-adapter';

/** Relink a missing or changed file to a new path. A changed file must be accepted explicitly. */
export function RelinkDialog({ source, onClose }: { source: Source | null; onClose: () => void }) {
  const relink = useRelinkSource();
  const [path, setPath] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [differs, setDiffers] = useState(false);
  useEffect(() => {
    setPath(source?.path ?? '');
    setError(null);
    setDiffers(false);
  }, [source]);
  if (!source) return null;
  const go = async (accept: boolean) => {
    setError(null);
    try {
      await relink.mutateAsync({ id: source.id, path: path.trim(), acceptChanged: accept });
      toast({ title: 'Linked to the new file', tone: 'success' });
      onClose();
    } catch (e) {
      if (e instanceof ApiError && (e.code === 'source_changed' || e.code === 'hash_mismatch'))
        setDiffers(true);
      else setError((e as Error).message);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      dirty={path !== (source.path ?? '')}
      busy={relink.isPending}
      title={`Relink “${source.title}”`}
      description="Point this source at the file's new location. The original is never copied or changed."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {differs ? (
            <Button variant="primary" loading={relink.isPending} onClick={() => void go(true)}>
              Use this file
            </Button>
          ) : (
            <Button
              variant="primary"
              loading={relink.isPending}
              disabledReason={path.trim() ? undefined : 'Enter the new path first'}
              onClick={() => void go(false)}
            >
              Relink
            </Button>
          )}
        </>
      }
    >
      <div className="lib-sheet">
        <div className="lib-field">
          <label className="t-label" htmlFor="relink-path">
            New file path
          </label>
          <div className="lib-pickrow">
            <input
              id="relink-path"
              className="lib-input lib-input--lg"
              value={path}
              onChange={(e) => {
                setPath(e.target.value);
                setDiffers(false);
              }}
            />
            <Button
              variant="secondary"
              disabledReason={
                window.speculate ? undefined : 'The file picker is only in the desktop app'
              }
              onClick={() =>
                void pickFiles('Choose the file', SOURCE_EXTENSIONS, false).then((p) => {
                  if (p[0]) {
                    setPath(p[0]);
                    setDiffers(false);
                  }
                })
              }
            >
              Choose file
            </Button>
          </div>
        </div>
        {differs ? (
          <p className="lib-banner" role="alert">
            The contents of {fileName(path)} differ from the file that was imported. Using it only
            affects future embeddings; passages already embedded keep their original text.
          </p>
        ) : null}
        {error ? (
          <p className="lib-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

/** Accept the changed file as it is now. */
export function AcceptChangeDialog({
  source,
  onClose,
}: {
  source: Source | null;
  onClose: () => void;
}) {
  const relink = useRelinkSource();
  return (
    <ConfirmDialog
      open={source !== null}
      onOpenChange={(o) => !o && onClose()}
      title={`Accept the changed file for “${source?.title ?? ''}”?`}
      description="Future embeddings will use the file as it is now. Passages already embedded keep their original text."
      confirmLabel="Accept change"
      onConfirm={() => {
        if (!source) return;
        void relink
          .mutateAsync({ id: source.id, path: source.path, acceptChanged: true })
          .then(() => toast({ title: 'Accepted the changed file', tone: 'success' }))
          .catch((e: Error) =>
            toast({ title: 'Could not accept the change', description: e.message, tone: 'danger' }),
          );
      }}
    />
  );
}

const NEW = '__new__';
/** Add sources to an existing collection or a new one. */
export function AddToCollectionDialog({
  sources,
  onClose,
}: {
  sources: readonly Source[];
  onClose: () => void;
}) {
  const collections = useCollections();
  const addMembers = useAddCollectionMembers();
  const create = useCreateCollection();
  const [target, setTarget] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { busy, run } = useBusyGuard();
  /** The collection "New collection…" made, kept so a retry after a failed step adds to it instead of making another. */
  const created = useRef<string | null>(null);
  const open = sources.length > 0;
  useEffect(() => {
    setTarget('');
    setName('');
    setError(null);
    created.current = null;
  }, [open]);
  const options = [
    ...(collections.data ?? []).map((c) => ({ value: c.id, label: c.name })),
    { value: NEW, label: 'New collection…' },
  ];
  const go = () =>
    run(async () => {
      setError(null);
      try {
        let id = target;
        if (target === NEW) {
          if (!created.current) {
            if (!name.trim()) {
              setError('Enter a name for the new collection.');
              return;
            }
            created.current = (await create.mutateAsync({ name: name.trim() })).id;
          }
          id = created.current;
        }
        await addMembers.mutateAsync({ id, sourceIds: sources.map((s) => s.id) });
        toast({
          title: `Added ${plural(sources.length, 'source text')} to the collection`,
          tone: 'success',
        });
        onClose();
      } catch (e) {
        setError((e as Error).message);
      }
    });
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      dirty={target !== '' || name !== ''}
      busy={busy}
      title="Add to collection"
      description={`${plural(sources.length, 'source text')} will join the collection. Nothing is moved or copied.`}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabledReason={target ? undefined : 'Choose a collection first'}
            onClick={() => void go()}
          >
            Add
          </Button>
        </>
      }
    >
      <div className="lib-sheet">
        <div className="lib-field">
          <span className="t-label">Collection</span>
          <Select
            label="Collection"
            value={target}
            onValueChange={setTarget}
            options={options}
            placeholder="Choose a collection"
          />
        </div>
        {target === NEW ? (
          <input
            className="lib-input lib-input--lg"
            aria-label="New collection name"
            placeholder="Collection name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        ) : null}
        {error ? (
          <p className="lib-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
