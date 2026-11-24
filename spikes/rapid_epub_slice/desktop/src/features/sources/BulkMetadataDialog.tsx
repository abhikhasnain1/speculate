import { useEffect, useId, useMemo, useState } from 'react';
import { Button, Dialog, IconButton, toast } from '../../ui';
import { usePatchSource } from '../../api/queries';
import { useBusyGuard } from '../library/common';
import { plural } from '../library/format';
import {
  isEmptyEdit,
  knownKeys,
  knownValues,
  planBulkMetadata,
  similarKey,
  similarValue,
  summariseFields,
  type Detailed,
  type MetadataEdit,
} from './bulkMetadata';

interface NewRow {
  key: string;
  value: string;
}

/**
 * Edit the metadata of every selected source at once: set a field on all of them, or take it off. The Filters charts in
 * Observe group sources by these fields, so the dialog offers the keys and values already in use (so "UK" and "U.K."
 * do not split a chart) and says when a value is only a respelling of one.
 */
export function BulkMetadataDialog({
  sources,
  all,
  onClose,
  noun = 'source text',
  things = 'sources',
  save,
}: {
  /** The selected sources; the dialog is open when there are any. */
  sources: readonly Detailed[];
  /** Every source, for the keys and values to suggest. */
  all: readonly Detailed[];
  onClose(): void;
  /** What the rows are, singular and plural ("text", "texts"). Sources by default. */
  noun?: string;
  things?: string;
  /** Saves one row's new metadata. Sources by default. */
  save?: (id: string, metadata: Record<string, string>) => Promise<unknown>;
}) {
  const patch = usePatchSource();
  const { busy, run } = useBusyGuard();
  const listId = useId();
  const open = sources.length > 0;
  const fields = useMemo(() => summariseFields(sources), [sources]);
  const keys = useMemo(() => knownKeys(all), [all]);
  /** Existing fields: the new value to set on all (blank leaves the field alone) and the ones to remove. */
  const [setTo, setSetTo] = useState<Record<string, string>>({});
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [rows, setRows] = useState<NewRow[]>([{ key: '', value: '' }]);
  const [error, setError] = useState('');
  useEffect(() => {
    setSetTo({});
    setRemoved(new Set());
    setRows([{ key: '', value: '' }]);
    setError('');
  }, [open]);

  const edit: MetadataEdit = useMemo(() => {
    const set: Record<string, string> = {};
    for (const [k, v] of Object.entries(setTo))
      if (v.trim() !== '' && !removed.has(k)) set[k] = v.trim();
    for (const r of rows)
      if (r.key.trim() !== '' && r.value.trim() !== '') set[r.key.trim()] = r.value.trim();
    return { set, remove: [...removed] };
  }, [setTo, removed, rows]);
  const plan = useMemo(() => planBulkMetadata(sources, edit), [sources, edit]);
  const half = rows.find((r) => (r.key.trim() === '') !== (r.value.trim() === ''));

  const apply = () =>
    run(async () => {
      setError('');
      if (half) return setError('Give each new field a name and a value, or clear the row.');
      const results = await Promise.allSettled(
        plan.map((p) =>
          save
            ? save(p.id, p.metadata)
            : patch.mutateAsync({ id: p.id, fields: { metadata: p.metadata } }),
        ),
      );
      const failed = results.filter((r) => r.status === 'rejected');
      if (failed.length > 0) {
        setError(
          `Could not save the metadata on ${failed.length} of ${plural(plan.length, noun)}: ${
            ((failed[0] as PromiseRejectedResult).reason as Error)?.message ?? 'unknown error'
          }`,
        );
        return;
      }
      toast({
        title: `Updated the metadata on ${plural(plan.length, noun)}`,
        tone: 'success',
      });
      onClose();
    });

  const setRow = (i: number, next: Partial<NewRow>) =>
    setRows((cur) => cur.map((r, j) => (j === i ? { ...r, ...next } : r)));

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      dirty={!isEmptyEdit(edit) || rows.some((r) => r.key !== '' || r.value !== '')}
      busy={busy}
      title="Edit metadata"
      description={`Changes ${plural(sources.length, noun)}. Fields you leave alone stay as they are.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabledReason={
              isEmptyEdit(edit)
                ? 'Set or remove a field first'
                : plan.length === 0
                  ? `Those ${things} already have exactly this`
                  : undefined
            }
            data-testid="bulk-meta-apply"
            onClick={() => void apply()}
          >
            {plan.length > 0 ? `Update ${plural(plan.length, noun)}` : 'Update'}
          </Button>
        </>
      }
    >
      <div className="lib-sheet" data-testid="bulk-meta">
        <datalist id={`${listId}-keys`}>
          {keys.map((k) => (
            <option key={k} value={k} />
          ))}
        </datalist>
        {fields.length > 0 ? (
          <div className="lib-field">
            <span className="t-label">Fields on these {things}</span>
            <ul className="lib-meta__list" aria-label={`Fields on these ${things}`}>
              {fields.map((f) => {
                const gone = removed.has(f.key);
                const vals = knownValues(all, f.key);
                const typed = setTo[f.key] ?? '';
                const alike = similarValue(typed.trim(), vals);
                return (
                  <li key={f.key} className="lib-meta__row" data-testid="bulk-meta-field">
                    <span
                      className="lib-meta__key t-13"
                      title={`${f.count} of ${sources.length} have it`}
                    >
                      {f.key}
                    </span>
                    <input
                      className="lib-input"
                      aria-label={`${f.key}: set on all`}
                      list={`${listId}-v-${f.key}`}
                      disabled={gone}
                      value={typed}
                      placeholder={
                        f.values.length > 1
                          ? `Mixed (${f.values.slice(0, 3).join(', ')}${f.values.length > 3 ? ', \u2026' : ''})`
                          : f.count < sources.length
                            ? `${f.values[0]} on ${f.count} of ${sources.length}`
                            : `${f.values[0]} (unchanged)`
                      }
                      onChange={(e) => setSetTo((cur) => ({ ...cur, [f.key]: e.target.value }))}
                    />
                    <datalist id={`${listId}-v-${f.key}`}>
                      {vals.map((v) => (
                        <option key={v} value={v} />
                      ))}
                    </datalist>
                    <IconButton
                      icon="trash"
                      size="sm"
                      label={gone ? `Keep ${f.key}` : `Remove ${f.key} from all`}
                      pressed={gone}
                      onClick={() =>
                        setRemoved((cur) => {
                          const next = new Set(cur);
                          if (next.has(f.key)) next.delete(f.key);
                          else next.add(f.key);
                          return next;
                        })
                      }
                    />
                    {alike ? (
                      <button
                        type="button"
                        className="lib-link t-meta"
                        onClick={() => setSetTo((cur) => ({ ...cur, [f.key]: alike }))}
                      >
                        Use {alike}, which is already in use
                      </button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
        <div className="lib-field">
          <span className="t-label">Add a field to all of them</span>
          {rows.map((r, i) => {
            const vals = knownValues(all, r.key.trim());
            const keyAlike = similarKey(r.key.trim(), keys);
            const valAlike = similarValue(r.value.trim(), vals);
            return (
              <div key={i} className="lib-meta__add" data-testid="bulk-meta-new">
                <input
                  className="lib-input"
                  aria-label={`New field ${i + 1}: name`}
                  placeholder="Field, such as year or region"
                  list={`${listId}-keys`}
                  value={r.key}
                  onChange={(e) => setRow(i, { key: e.target.value })}
                />
                <input
                  className="lib-input"
                  aria-label={`New field ${i + 1}: value`}
                  placeholder="Value"
                  list={`${listId}-nv-${i}`}
                  value={r.value}
                  onChange={(e) => setRow(i, { value: e.target.value })}
                />
                <datalist id={`${listId}-nv-${i}`}>
                  {vals.map((v) => (
                    <option key={v} value={v} />
                  ))}
                </datalist>
                {keyAlike ? (
                  <button
                    type="button"
                    className="lib-link t-meta"
                    onClick={() => setRow(i, { key: keyAlike })}
                  >
                    Use {keyAlike}, which is already in use
                  </button>
                ) : null}
                {valAlike ? (
                  <button
                    type="button"
                    className="lib-link t-meta"
                    onClick={() => setRow(i, { value: valAlike })}
                  >
                    Use {valAlike}, which is already in use
                  </button>
                ) : null}
              </div>
            );
          })}
          <div>
            <Button
              size="sm"
              variant="ghost"
              icon="plus"
              onClick={() => setRows((cur) => [...cur, { key: '', value: '' }])}
            >
              Add another field
            </Button>
          </div>
        </div>
        {error ? (
          <p className="lib-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
