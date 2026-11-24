import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent, ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import { useApi } from '../../api/provider';
import { unwrap } from '../../api/client';
import { invalidateEntity } from '../../api/queries';
import type { EntityKind } from '../../api/queries';
import type { TrashKind } from '../../api/types';
import { Button, Dialog, EmptyState, IconButton, toast } from '../../ui';
import type { HeaderFilterChip } from '../../ui';
import type { ProjectItemKind } from '../../api/types';
import { EditableTags } from '../tags';
import { BulkProjectMenu } from '../projects/ProjectMembership';
import { bulkResults, reportBulkFailures, tally } from './bulk';
import { plural } from './format';
import { canReveal, revealPath, useActiveProject } from './shell-adapter';
import './library.css';

// ---------------------------------------------------------------------------------------------------------------
// Query state

export type ListState = 'ready' | 'loading' | 'error';

/** Maps a TanStack query onto LibraryView's three states. Refetching keeps showing the old rows. */
export function listState(...queries: UseQueryResult<unknown>[]): ListState {
  if (queries.some((q) => q.isError && q.data === undefined)) return 'error';
  if (queries.some((q) => q.isPending)) return 'loading';
  return 'ready';
}

export function errorText(...queries: UseQueryResult<unknown>[]): string {
  const e = queries.find((q) => q.isError)?.error as Error | undefined;
  return e?.message || 'The library could not be loaded.';
}

// ---------------------------------------------------------------------------------------------------------------
// Inspector building blocks

export function InspectorSection({
  title,
  action,
  children,
  testId,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <section className="lib-insp__section" aria-label={title} data-testid={testId}>
      <header className="lib-insp__sechead">
        <h3 className="t-label">{title}</h3>
        {action}
      </header>
      {children}
    </section>
  );
}

/**
 * A file path in an inspector. It wraps at the separators (never mid-name), and Copy puts the whole path on the
 * clipboard. With `reveal` (the desktop app) the path is a link that shows the file in its folder.
 */
export function PathValue({ path, reveal = true }: { path: string; reveal?: boolean }) {
  const parts = path.split(/([/\\])/);
  const text = parts.map((p, i) =>
    p === '/' || p === '\\' ? (
      <span key={i}>
        {p}
        <wbr />
      </span>
    ) : (
      <span key={i}>{p}</span>
    ),
  );
  const copy = () => {
    void navigator.clipboard
      ?.writeText(path)
      .then(() => toast({ title: 'Path copied', tone: 'success' }))
      .catch(() => toast({ title: 'Could not copy the path', tone: 'danger' }));
  };
  return (
    <span className="lib-path" data-testid="path-value">
      {reveal && canReveal() ? (
        <button
          type="button"
          className="lib-link lib-path__text"
          title={`${path}\nShow this file in its folder`}
          onClick={() => revealPath(path)}
        >
          {text}
        </button>
      ) : (
        <span className="lib-path__text" title={path}>
          {text}
        </span>
      )}
      <IconButton icon="copy" size="sm" label="Copy path" onClick={copy} />
    </span>
  );
}

export function KeyValue({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="lib-kv">
      <dt className="t-meta">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/**
 * Saves each record's tags and says how many failed (the others are saved). Resolves to the number that failed.
 */
export async function saveBulkTags(
  edits: readonly { id: string; tags: string[] }[],
  save: (id: string, tags: string[]) => Promise<unknown>,
  noun = 'source text',
): Promise<number> {
  const results = await Promise.allSettled(edits.map((e) => save(e.id, e.tags)));
  const failed = results.filter((r) => r.status === 'rejected');
  if (failed.length > 0)
    toast({
      tone: 'danger',
      title: `Could not save the tags on ${failed.length} of ${plural(edits.length, noun)}`,
      description: ((failed[0] as PromiseRejectedResult).reason as Error)?.message,
    });
  return failed.length;
}

export interface MultiInspectorProps {
  /** What the rows are: "source text", "database". */
  noun: string;
  items: readonly { id: string; title: string; tags?: readonly string[] }[];
  /** Tags editable for all selected rows. Leave out for records that have none (trash, groups, zines). */
  onSaveTags?: (id: string, tags: string[]) => Promise<unknown>;
  /** The rows' kind in a project. Leave out for records that cannot be added to one. */
  projectKind?: ProjectItemKind;
  /** Extra actions that come before Delete: Embed, Restore. */
  actions?: ReactNode;
  onDelete?: () => void;
  deleteLabel?: string;
  deleteBusy?: boolean;
  testId?: string;
}

/** What every library screen shows when two or more rows are selected: count, shared tags, add to project, delete. */
export function MultiInspector({
  noun,
  items,
  onSaveTags,
  projectKind,
  actions,
  onDelete,
  deleteLabel = 'Delete',
  deleteBusy,
  testId = 'inspector-multi',
}: MultiInspectorProps) {
  const common = (items[0]?.tags ?? []).filter((t) =>
    items.every((s) => (s.tags ?? []).some((x) => x.toLowerCase() === t.toLowerCase())),
  );
  return (
    <div className="lib-insp" data-testid={testId}>
      <div>
        <h2 className="lib-insp__title t-title">{plural(items.length, noun)} selected</h2>
        <p className="lib-insp__sub">
          {items
            .slice(0, 4)
            .map((s) => s.title)
            .join(', ')}
          {items.length > 4 ? ` and ${items.length - 4} more` : ''}
        </p>
      </div>
      {onSaveTags ? (
        <InspectorSection title="Tags on all selected">
          <EditableTags
            label={`Tags on all selected ${plural(items.length, noun).replace(/^[\d,]+ /, '')}`}
            value={common}
            onChange={(next) => {
              const added = next.filter((t) => !common.includes(t));
              const removed = common.filter((t) => !next.includes(t));
              void saveBulkTags(
                items.map((s) => ({
                  id: s.id,
                  tags: [
                    ...(s.tags ?? []).filter((t) => !removed.includes(t)),
                    ...added.filter(
                      (a) => !(s.tags ?? []).some((t) => t.toLowerCase() === a.toLowerCase()),
                    ),
                  ],
                })),
                onSaveTags,
                noun,
              );
            }}
          />
        </InspectorSection>
      ) : null}
      {projectKind ? (
        <InspectorSection title="Projects">
          <BulkProjectMenu kind={projectKind} itemIds={items.map((i) => i.id)} />
        </InspectorSection>
      ) : null}
      {actions || onDelete ? (
        <div className="lib-insp__actions">
          {actions}
          {onDelete ? (
            <Button variant="danger" icon="trash" loading={deleteBusy} onClick={onDelete}>
              {deleteLabel}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function SavingNote({ saving }: { saving: boolean }) {
  return (
    <span className="lib-saving t-meta" role="status" aria-live="polite">
      {saving ? 'Saving…' : ''}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Busy guard: one run at a time

/**
 * Runs an async action once at a time. A second call while one is pending is ignored (Enter twice, a click and a
 * shortcut), and `busy` lets the buttons show it and disable themselves. The ref makes the guard hold even before
 * React has rendered `busy`.
 */
export function useBusyGuard() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
    if (running.current) return undefined;
    running.current = true;
    setBusy(true);
    try {
      return await action();
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);
  return { busy, run };
}

// ---------------------------------------------------------------------------------------------------------------
// Metadata (key/value) editor

export function MetadataEditor({
  value,
  onChange,
  label = 'Metadata',
}: {
  value: Record<string, unknown>;
  onChange: (next: Record<string, string>) => void;
  label?: string;
}) {
  const entries = Object.entries(value).map(([k, v]) => [k, String(v ?? '')] as const);
  const [k, setK] = useState('');
  const [v, setV] = useState('');
  const asStrings = (): Record<string, string> => Object.fromEntries(entries);
  const add = (e?: FormEvent) => {
    e?.preventDefault();
    const key = k.trim();
    if (!key) return;
    onChange({ ...asStrings(), [key]: v.trim() });
    setK('');
    setV('');
  };
  // Enter in either new-field box adds the field. Handled here rather than left to the form's implicit submission, which
  // the page can lose (F16: "Enter does nothing, click + Add").
  const enterAdds = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    e.preventDefault();
    add();
  };
  return (
    <div className="lib-meta" role="group" aria-label={label}>
      {entries.length === 0 ? (
        <p className="t-meta">
          No metadata yet. Fields are stamped onto every passage when embedded.
        </p>
      ) : (
        <ul className="lib-meta__list">
          {entries.map(([key, val]) => (
            <li key={key} className="lib-meta__row">
              <span className="lib-meta__key t-13">{key}</span>
              <input
                className="lib-input"
                aria-label={`${key} value`}
                defaultValue={val}
                key={`${key}:${val}`}
                onBlur={(e) => {
                  if (e.target.value !== val) onChange({ ...asStrings(), [key]: e.target.value });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                }}
              />
              <IconButton
                icon="close"
                size="sm"
                label={`Remove ${key}`}
                onClick={() => {
                  const next = asStrings();
                  delete next[key];
                  onChange(next);
                }}
              />
            </li>
          ))}
        </ul>
      )}
      <form className="lib-meta__add" onSubmit={add}>
        <input
          className="lib-input"
          aria-label="New field name"
          placeholder="Field"
          value={k}
          onChange={(e) => setK(e.target.value)}
          onKeyDown={enterAdds}
        />
        <input
          className="lib-input"
          aria-label="New field value"
          placeholder="Value"
          value={v}
          onChange={(e) => setV(e.target.value)}
          onKeyDown={enterAdds}
        />
        <Button
          size="sm"
          variant="secondary"
          icon="plus"
          type="submit"
          disabledReason={k.trim() ? undefined : 'Enter a field name first'}
        >
          Add
        </Button>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Prompt dialog: one text field

export function PromptDialog({
  open,
  onOpenChange,
  title,
  description,
  label,
  initial = '',
  confirmLabel,
  placeholder,
  onSubmit,
  validate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  label: string;
  initial?: string;
  confirmLabel: string;
  placeholder?: string;
  onSubmit: (value: string) => void | Promise<void>;
  validate?: (value: string) => string | null;
}) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const { busy, run } = useBusyGuard();
  useEffect(() => {
    if (open) {
      setValue(initial);
      setError(null);
    }
  }, [open, initial]);
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    const v = value.trim();
    const problem = validate ? validate(v) : v ? null : 'Enter a name.';
    if (problem) {
      setError(problem);
      return;
    }
    await run(async () => {
      try {
        await onSubmit(v);
        onOpenChange(false);
      } catch (err) {
        setError((err as Error).message);
      }
    });
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      size="sm"
      dirty={value !== initial}
      busy={busy}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form onSubmit={(e) => void submit(e)} className="lib-prompt">
        <label className="t-label" htmlFor="lib-prompt-field">
          {label}
        </label>
        <input
          id="lib-prompt-field"
          className="lib-input lib-input--lg"
          value={value}
          placeholder={placeholder}
          onChange={(e) => setValue(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'lib-prompt-error' : undefined}
          autoComplete="off"
        />
        {error ? (
          <p id="lib-prompt-error" className="lib-error" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Delete to Trash with Undo

const DELETE_ENTITY: Record<string, EntityKind> = {
  source: 'source',
  collection: 'collection',
  db: 'database',
  text: 'text',
  project: 'project',
  variant: 'variant',
  group: 'group',
  zine: 'zine',
};

export function useTrashActions() {
  const api = useApi();
  const qc = useQueryClient();
  return useMemo(() => {
    const refresh = (kind: TrashKind) =>
      invalidateEntity(qc, DELETE_ENTITY[kind] ?? 'trash', 'trash');
    /**
     * Restores items in one request. Failures are named, with a Retry for just those. Resolves to how many are back.
     * `announce` also says "Restored ..." on success (the Trash screen does; the Undo of a delete stays quiet).
     */
    const restoreItems = async (
      items: readonly { kind: TrashKind; id: string; title: string }[],
      announce = false,
    ): Promise<number> => {
      const requested = items.map((i) => ({ kind: i.kind, id: i.id }));
      const results = bulkResults(await api.trashBulk('restore', requested), requested);
      await refresh(items[0]?.kind ?? 'source');
      if (items.some((i) => i.kind !== items[0]?.kind)) await invalidateEntity(qc, 'trash');
      const t = tally(results);
      if (announce && t.done > 0)
        toast({
          title:
            items.length === 1
              ? `Restored “${items[0]!.title}”`
              : `Restored ${plural(t.done, 'item')}`,
          tone: 'success',
        });
      reportBulkFailures({
        tally: t,
        past: 'restored',
        verb: 'restore',
        retry: (failed) =>
          restoreItems(
            items.filter((i) => failed.some((f) => f.kind === i.kind && f.id === i.id)),
            announce,
          ),
      });
      return t.done;
    };
    const restore = (kind: TrashKind, ids: string[]) =>
      restoreItems(ids.map((id) => ({ kind, id, title: id })));
    /** Reversible delete: moves to Trash in one request and offers Undo (8 s). */
    const moveToTrash = async (
      kind: TrashKind,
      items: readonly { id: string; title: string }[],
      noun: string,
      onDone?: () => void,
      /** What still uses an item (for example the variants made from a group). Named in the toast: Trash keeps it until those go. */
      usedBy?: (id: string) => readonly string[],
    ): Promise<void> => {
      const requested = items.map((i) => ({ kind, id: i.id }));
      const results = bulkResults(await api.trashBulk('delete', requested), requested);
      await refresh(kind);
      const t = tally(results);
      reportBulkFailures({
        tally: t,
        past: 'moved to Trash',
        verb: 'move to Trash',
        retry: (failed) =>
          moveToTrash(
            kind,
            items.filter((i) => failed.some((f) => f.id === i.id)),
            noun,
            onDone,
            usedBy,
          ),
      });
      if (t.done === 0) return;
      onDone?.();
      // Undo brings back only what this request moved (not items that were already in the Trash).
      const moved = items.filter((i) => results.some((r) => r.id === i.id && r.ok && !r.already));
      if (moved.length === 0) return;
      const what = moved.length === 1 ? `“${moved[0]!.title}”` : plural(moved.length, noun);
      const kept = moved.flatMap((d) => {
        const uses = usedBy?.(d.id) ?? [];
        return uses.length === 0
          ? []
          : [
              `“${d.title}” is still used by ${uses.slice(0, 2).join(', ')}${uses.length > 2 ? ` and ${uses.length - 2} more` : ''}`,
            ];
      });
      toast({
        title: `Moved ${what} to Trash`,
        description:
          kept.length === 0
            ? undefined
            : `${kept.slice(0, 2).join('. ')}${kept.length > 2 ? `. And ${kept.length - 2} more are in use` : ''}. Empty trash keeps ${kept.length === 1 ? 'it' : 'them'} until ${kept.length === 1 ? 'that is' : 'those are'} deleted.`,
        tone: kept.length === 0 ? 'neutral' : 'warning',
        onUndo: () =>
          restore(
            kind,
            moved.map((d) => d.id),
          ),
      });
    };
    return { moveToTrash, restore, restoreItems };
  }, [api, qc]);
}

/** Runs a mutation promise, turning a failure into an error toast. Returns true on success. */
export async function attempt<T>(p: Promise<T>, failure = 'That did not work'): Promise<T | null> {
  try {
    return await p;
  } catch (e) {
    toast({ title: failure, description: (e as Error).message, tone: 'danger' });
    return null;
  }
}

export { unwrap };

// ---------------------------------------------------------------------------------------------------------------
// Project filter chip

export function projectChip(
  project: { id: string; name: string } | null,
  active: boolean,
  toggle: () => void,
  /** The project has no items yet, so it narrows nothing: say so, so the full list is not a surprise. */
  empty = false,
): HeaderFilterChip[] {
  if (!project) return [];
  return [
    {
      id: 'in-project',
      label: empty
        ? `Active project ▸ ${project.name} (empty, showing everything)`
        : `In project ▸ ${project.name}`,
      active,
      onToggle: toggle,
    },
  ];
}

// ---------------------------------------------------------------------------------------------------------------
// "Nothing matches": names the active project when it is part of the reason, and clears it with the other filters

export function NoMatches({
  noun,
  project,
  filtered,
  onClear,
  clearLabel = 'Clear filters',
}: {
  /** Plural noun: "collections". */
  noun: string;
  /** The active project, when one is filtering this list. */
  project: { id: string; name: string } | null;
  /** A search or filter other than the project is also active. */
  filtered: boolean;
  /** Clears the screen's own search and filters. The active project stays: ending it is its own button. */
  onClear: () => void;
  clearLabel?: string;
}) {
  const active = useActiveProject();
  return (
    <EmptyState
      illustration="search"
      title={project ? `No ${noun} in “${project.name}”` : `No ${noun} match`}
      description={
        project
          ? filtered
            ? `Only “${project.name}” is shown, and your search and filters leave nothing in it.`
            : `“${project.name}” is the active project, so only its items show.`
          : 'Nothing fits the current search and filters.'
      }
      actions={
        <>
          {filtered || !project ? <Button onClick={onClear}>{clearLabel}</Button> : null}
          {project ? (
            <Button onClick={() => active.setProjectId(null)}>Show whole library</Button>
          ) : null}
        </>
      }
    />
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Persisted per-screen view preferences

export function useStoredState<T extends string>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      return (localStorage.getItem(key) as T | null) ?? initial;
    } catch {
      return initial;
    }
  });
  const set = (next: T) => {
    if (next === v) return;
    setV(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      /* private mode: the choice lasts for this session */
    }
  };
  return [v, set];
}

/** Keeps a ref to the latest value, for callbacks created once. */
export function useLatest<T>(value: T) {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

/** Download a text as a file (the browser's save flow; Electron shows its save dialog). */
export function downloadText(filename: string, text: string, mime = 'text/plain'): void {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
