import { useEffect, useRef, useState } from 'react';
import { useCreateGroup } from '../../../api/queries';
import type { Group, Hit, MustContain, QuerySpec } from '../../../api/types';
import { Button, Dialog } from '../../../ui';
import { axisValueTitle, displayQuery, firstWords, plural, scoreFor } from '../lib/format';

export interface SaveContext {
  dbId: string;
  spec: QuerySpec;
  topN: number;
  perSource: boolean;
  /** Spread out is on: the engine picks the members in that order, then freezes the ranks. */
  diversify?: boolean;
  /** The filters the results were found under: the engine re-runs the query with them. */
  onlySources?: string[];
  mustContain?: MustContain | null;
  hits: readonly Hit[];
  excluded: ReadonlySet<string>;
  defaultName: string;
  /** Source titles by source id (Distinctive passages names its sources). */
  titles?: Readonly<Record<string, string>>;
  title?: string;
  confirmLabel?: string;
}

/** "Save as paragraph group": name, description and the passages to leave out. The engine re-runs the query and freezes ranks and scores. */
export function SaveGroupDialog({
  open,
  onOpenChange,
  ctx,
  onSaved,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  ctx: SaveContext;
  onSaved(group: Group): void;
}) {
  const create = useCreateGroup();
  const [name, setName] = useState(ctx.defaultName);
  const [description, setDescription] = useState('');
  const [skip, setSkip] = useState<Set<string>>(new Set(ctx.excluded));
  const [error, setError] = useState('');
  /** Set the moment a save starts, before React re-renders: a second Enter or click cannot start another. */
  const saving = useRef(false);

  useEffect(() => {
    if (!open) return;
    setName(ctx.defaultName);
    setDescription('');
    setSkip(new Set(ctx.excluded));
    setError('');
    create.reset();
    saving.current = false;
  }, [open]);

  const submit = () => {
    if (saving.current || create.isPending) return;
    const nm = name.trim();
    if (nm === '') return setError('Give the group a name.');
    const kept = ctx.hits.filter((h) => !skip.has(h.chunk_id)).length;
    if (ctx.hits.length > 0 && kept === 0)
      return setError('Keep at least one passage in the group.');
    setError('');
    saving.current = true;
    // mutateAsync, not mutate callbacks: the result still reaches the caller if the dialog is closed meanwhile.
    create
      .mutateAsync({
        name: nm,
        description: description.trim(),
        db_id: ctx.dbId,
        query: ctx.spec,
        top_n: ctx.topN,
        per_source: ctx.perSource,
        ...(ctx.diversify ? { diversify: true } : {}),
        ...(ctx.onlySources ? { only_sources: ctx.onlySources } : {}),
        ...(ctx.mustContain ? { must_contain: ctx.mustContain } : {}),
        ...(skip.size > 0 ? { excluded_chunk_ids: [...skip] } : {}),
      })
      .then((group) => {
        onOpenChange(false);
        onSaved(group);
      })
      .catch((e: unknown) => {
        saving.current = false;
        setError(e instanceof Error && e.message ? e.message : 'The group could not be saved.');
      });
  };

  // Closing mid-save would drop the result, so the dialog stays until the save has finished.
  const close = (o: boolean) => {
    if (!o && (saving.current || create.isPending)) return;
    onOpenChange(o);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={close}
      title={ctx.title ?? 'Save as paragraph group'}
      description={`${displayQuery(ctx.spec, ctx.titles)} \u00b7 ${ctx.topN} passages${ctx.perSource ? ' per source' : ''}. Saving freezes the current ranks and scores under this name.`}
      size="md"
      className="sp-obs-savedlg"
      footer={
        <>
          {error ? (
            <p
              className="sp-obs-notice sp-obs-notice--error sp-obs-savedlg__error"
              role="alert"
              data-testid="save-error"
            >
              {error}
            </p>
          ) : null}
          {ctx.diversify ? (
            <span className="t-meta sp-obs-savedlg__note" data-testid="save-spread-note">
              Spread-out ordering is saved as ranked now.
            </span>
          ) : null}
          {ctx.hits.length > 0 ? (
            <span className="t-meta sp-obs-savedlg__note" data-testid="save-count">
              {plural(ctx.hits.length - skip.size, 'passage')} will be saved.
            </span>
          ) : null}
          <Button variant="ghost" disabled={create.isPending} onClick={() => close(false)}>
            Cancel
          </Button>
          <Button variant="primary" loading={create.isPending} onClick={submit}>
            {ctx.confirmLabel ?? 'Save group'}
          </Button>
        </>
      }
    >
      <form
        className="sp-obs-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label className="sp-obs-form__field">
          <span>Name</span>
          <input
            className="sp-obs-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Name this group"
            data-autofocus
          />
        </label>
        <label className="sp-obs-form__field">
          <span>Description (optional)</span>
          <textarea
            className="sp-obs-input"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        {ctx.hits.length > 0 ? (
          <fieldset className="sp-obs-form__list">
            <legend>Passages in the group. Untick any you want to leave out.</legend>
            <div className="sp-obs-form__scroll">
              {ctx.hits.map((h) => (
                <label
                  key={h.chunk_id}
                  className="sp-obs-check"
                  title={`${h.source_title} \u00b7 ${scoreFor(h, ctx.spec)}${h.axis_value != null ? ` · ${axisValueTitle(h.axis_value)}` : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={!skip.has(h.chunk_id)}
                    onChange={(e) => {
                      const next = new Set(skip);
                      if (e.target.checked) next.delete(h.chunk_id);
                      else next.add(h.chunk_id);
                      setSkip(next);
                    }}
                  />
                  <span>
                    #{h.rank} {firstWords(h.text, 9)}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
