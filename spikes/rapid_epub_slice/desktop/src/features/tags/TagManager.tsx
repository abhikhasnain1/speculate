import { useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  IconButton,
  InlineEdit,
  Popover,
  SearchField,
  Sheet,
  SkeletonList,
  SwatchPicker,
  tagColor,
  toast,
  toastUndo,
} from '../../ui';
import { TAG_KINDS, useCreateTag, useDeleteTag, usePatchTag, useRestoreTag, useTags } from './api';
import type { TagInfo } from './api';
import { useTagManagerStore } from './store';
import { useHostClaim } from '../library/hosts';

/** One rule for a tag name, shared by rename and New tag. */
export function tagNameError(v: string): string | null {
  return !v
    ? 'A tag needs a name'
    : v.length > 40
      ? 'At most 40 characters'
      : v.includes('/')
        ? 'No slashes'
        : null;
}

/** The "New tag" row: colour, name, Add. Enter submits; a name that exists (in any letter case) is refused. */
function NewTagRow({ all }: { all: readonly TagInfo[] }) {
  const create = useCreateTag();
  const [name, setName] = useState('');
  const [color, setColor] = useState<string | null>(null);
  const [colourOpen, setColourOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (create.isPending) return;
    const v = name.trim();
    const bad =
      tagNameError(v) ??
      (all.some((t) => t.name.toLowerCase() === v.toLowerCase())
        ? `A tag called “${all.find((t) => t.name.toLowerCase() === v.toLowerCase())?.name}” already exists`
        : null);
    if (bad) {
      setError(bad);
      input.current?.focus();
      return;
    }
    try {
      await create.mutateAsync({ name: v, color });
      toast({ title: `Added “${v}”`, tone: 'success' });
      setName('');
      setColor(null);
      setError(null);
      input.current?.focus();
    } catch (err) {
      setError((err as Error).message);
      input.current?.focus();
    }
  };

  return (
    <form className="lib-tagnew" data-testid="tag-new" onSubmit={(e) => void submit(e)} noValidate>
      <div className="lib-tagnew__row">
        <Popover
          open={colourOpen}
          onOpenChange={setColourOpen}
          label="Colour of the new tag"
          trigger={
            <button
              type="button"
              className="lib-swatch"
              style={{ background: tagColor(color ?? undefined) }}
              aria-label="Colour of the new tag"
            />
          }
        >
          <SwatchPicker
            label="Colour of the new tag"
            value={color ?? '#808080'}
            onChange={(hex) => setColor(hex.toUpperCase())}
          />
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setColor(null);
              setColourOpen(false);
            }}
          >
            No colour
          </Button>
        </Popover>
        <input
          ref={input}
          className="lib-input lib-tagnew__name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (error) setError(null);
          }}
          placeholder="New tag name"
          aria-label="New tag name"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'tag-new-error' : undefined}
          maxLength={80}
        />
        <Button
          type="submit"
          size="sm"
          variant="primary"
          icon="plus"
          loading={create.isPending}
          disabled={!name.trim()}
        >
          Add tag
        </Button>
      </div>
      {error ? (
        <p id="tag-new-error" role="alert" className="lib-tagnew__error">
          {error}
        </p>
      ) : null}
    </form>
  );
}

function Row({
  tag,
  all,
  onMerge,
}: {
  tag: TagInfo;
  all: readonly TagInfo[];
  onMerge: (from: TagInfo, into: TagInfo) => void;
}) {
  const patch = usePatchTag();
  const del = useDeleteTag();
  const restore = useRestoreTag();
  const [colourOpen, setColourOpen] = useState(false);

  const rename = async (next: string) => {
    const clash = all.find(
      (t) =>
        t.name.toLowerCase() === next.toLowerCase() &&
        t.name.toLowerCase() !== tag.name.toLowerCase(),
    );
    if (clash) {
      onMerge(tag, clash);
      return;
    }
    await patch.mutateAsync({ name: tag.name, fields: { name: next } });
    toast({ title: `Renamed to “${next}”`, tone: 'success' });
  };
  /** Resolves to whether the colour was saved; a failure is shown as a toast. */
  const setColour = async (hex: string | null): Promise<boolean> => {
    try {
      await patch.mutateAsync({ name: tag.name, fields: { color: hex } });
      return true;
    } catch (e) {
      toast({
        title: 'Could not change the colour',
        description: (e as Error).message,
        tone: 'danger',
      });
      return false;
    }
  };
  const remove = async () => {
    if (del.isPending) return;
    try {
      const out = await del.mutateAsync(tag.name);
      // A failed Undo is reported by the toast itself ("Could not undo"); a good one says so too.
      toastUndo(`Deleted “${tag.name}” (${out.affected.length} items)`, async () => {
        await restore.mutateAsync(tag.name);
        toast({ title: `Restored “${tag.name}”`, tone: 'success' });
      });
    } catch (e) {
      toast({
        title: 'Could not delete the tag',
        description: (e as Error).message,
        tone: 'danger',
      });
    }
  };

  return (
    <tr data-testid={`tag-row-${tag.name}`}>
      <td className="lib-tagtable__colour">
        <Popover
          open={colourOpen}
          onOpenChange={setColourOpen}
          label={`Colour of ${tag.name}`}
          trigger={
            <button
              type="button"
              className="lib-swatch"
              style={{ background: tagColor(tag.color ?? undefined) }}
              aria-label={`Colour of ${tag.name}`}
            />
          }
        >
          <SwatchPicker
            label={`Colour of ${tag.name}`}
            value={tag.color ?? '#808080'}
            onChange={(hex) => void setColour(hex.toUpperCase())}
          />
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void setColour(null).then((saved) => saved && setColourOpen(false))}
          >
            Remove colour
          </Button>
        </Popover>
      </td>
      <th scope="row" className="lib-tagtable__name">
        <InlineEdit
          label={`Name of ${tag.name}`}
          value={tag.name}
          onCommit={rename}
          validate={tagNameError}
        />
      </th>
      {TAG_KINDS.map((k) => (
        <td key={k.kind} className="lib-tagtable__count t-meta">
          {tag.counts[k.kind] ?? 0}
        </td>
      ))}
      <td className="lib-tagtable__act">
        <IconButton
          icon="trash"
          size="sm"
          label={`Delete tag ${tag.name}`}
          disabled={del.isPending}
          onClick={() => void remove()}
        />
      </td>
    </tr>
  );
}

export interface TagManagerSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** The tag manager: colour, name and usage per kind, inline rename (merging after confirmation), delete with Undo. */
export function TagManagerSheet({ open, onOpenChange }: TagManagerSheetProps) {
  const q = useTags();
  const patch = usePatchTag();
  const [search, setSearch] = useState('');
  const [merge, setMerge] = useState<{ from: TagInfo; into: TagInfo } | null>(null);
  const tags = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (q.data ?? []).filter((t) => !needle || t.name.toLowerCase().includes(needle));
  }, [q.data, search]);

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="Tags"
      description="Add, rename, recolour, merge or delete tags. Changes apply everywhere a tag is used."
      width={620}
    >
      <div className="lib-tagmgr" data-testid="tag-manager">
        <NewTagRow all={q.data ?? []} />
        <SearchField
          value={search}
          onValueChange={setSearch}
          placeholder="Find a tag"
          label="Find a tag"
          size="sm"
        />
        {q.isLoading ? (
          <SkeletonList rows={5} label="Loading tags" />
        ) : q.isError ? (
          <ErrorState message="The tags could not be loaded." onRetry={() => void q.refetch()} />
        ) : tags.length === 0 ? (
          <EmptyState
            compact
            illustration="tray"
            title={search ? 'No tags match' : 'No tags yet'}
            description={
              search
                ? 'Try a different search.'
                : 'Add your first tag above. Tags you put on sources, texts, databases and projects appear here too.'
            }
          />
        ) : (
          <table className="lib-tagtable">
            <caption className="sp-sr-only">Tags and where they are used</caption>
            <thead>
              <tr>
                <th scope="col">Colour</th>
                <th scope="col">Name</th>
                {TAG_KINDS.map((k) => (
                  <th key={k.kind} scope="col" className="lib-tagtable__count">
                    {k.label}
                  </th>
                ))}
                <th scope="col">
                  <span className="sp-sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {tags.map((t) => (
                <Row
                  key={t.name}
                  tag={t}
                  all={q.data ?? []}
                  onMerge={(from, into) => setMerge({ from, into })}
                />
              ))}
            </tbody>
          </table>
        )}
      </div>
      <ConfirmDialog
        open={merge !== null}
        onOpenChange={(o) => !o && setMerge(null)}
        title={merge ? `Merge “${merge.from.name}” into “${merge.into.name}”?` : 'Merge tags'}
        description={
          merge
            ? `Every record tagged “${merge.from.name}” will use “${merge.into.name}” instead. “${merge.from.name}” will no longer exist.`
            : ''
        }
        confirmLabel="Merge"
        onConfirm={() => {
          if (!merge) return;
          const m = merge;
          void patch
            .mutateAsync({ name: m.from.name, fields: { name: m.into.name } })
            .then(() => toast({ title: `Merged into “${m.into.name}”`, tone: 'success' }))
            .catch((e: Error) =>
              toast({ title: 'Could not merge', description: e.message, tone: 'danger' }),
            );
        }}
      />
    </Sheet>
  );
}

/** Mount in a screen (or the shell): renders the sheet when openTagManager() is called. */
export function TagManagerHost() {
  const active = useHostClaim('tag-manager');
  const open = useTagManagerStore((s) => s.open);
  const setOpen = useTagManagerStore((s) => s.setOpen);
  if (!active) return null;
  return <TagManagerSheet open={open} onOpenChange={setOpen} />;
}
