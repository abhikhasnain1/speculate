import { useEffect, useMemo, useRef, useState } from 'react';
import { useCreateLabel, usePatchLabel } from '../../../api/queries';
import type { Facets, SavedLabel } from '../../../api/types';
import { Button, Dialog, Select, Switch } from '../../../ui';
import { plural } from '../lib/format';
import { SEED_NOTE } from '../lib/labels';

/** What the dialog is for: a label from the examples in the tray, a label from a book tag or field, or the details of one that exists. */
export type LabelDialogMode = 'examples' | 'seed' | 'details';

export interface SaveLabelDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  mode: LabelDialogMode;
  dbId: string;
  /** The passages ticked in "Like these, not those" (mode `examples`). */
  like?: readonly string[];
  unlike?: readonly string[];
  /** The database's source fields (mode `seed`). */
  facets?: Facets | null;
  /** The label being renamed (mode `details`). */
  label?: SavedLabel | null;
  onSaved(label: SavedLabel): void;
}

/** A seed is offered for fields whose values name groups of books: tags, authors and the metadata fields with a few values. */
function seedFields(facets: Facets | null | undefined) {
  return (facets?.fields ?? [])
    .map((f) => ({ ...f, values: f.values.filter((v) => v.role === 'value') }))
    .filter((f) => f.kind === 'categorical' && f.values.length >= 1);
}

const NONE = '__none__';

/**
 * Saves a label: a name and a description, and what it learns from. A label from examples takes the passages ticked in
 * the tray; a label from a book tag takes every passage of the books with that tag as examples (and, if asked, the other
 * books as counter-examples). Said plainly in the dialog: a book tag describes the book, not each passage.
 */
export function SaveLabelDialog(p: SaveLabelDialogProps) {
  const create = useCreateLabel();
  const patch = usePatchLabel();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [field, setField] = useState(NONE);
  const [value, setValue] = useState(NONE);
  const [others, setOthers] = useState(true);
  const [error, setError] = useState('');
  const saving = useRef(false);
  const pending = create.isPending || patch.isPending;
  const fields = useMemo(() => seedFields(p.facets), [p.facets]);
  const chosen = fields.find((f) => f.key === field);
  const chosenValue = chosen?.values.find((v) => v.value === value);

  useEffect(() => {
    if (!p.open) return;
    setName(p.mode === 'details' ? (p.label?.name ?? '') : '');
    setDescription(p.mode === 'details' ? (p.label?.description ?? '') : '');
    setField(NONE);
    setValue(NONE);
    setOthers(true);
    setError('');
    create.reset();
    patch.reset();
    saving.current = false;
  }, [p.open]);

  const like = p.like?.length ?? 0;
  const unlike = p.unlike?.length ?? 0;

  const submit = () => {
    if (saving.current || pending) return;
    const nm = name.trim();
    if (nm === '') return setError('Give the label a name.');
    if (p.mode === 'examples' && like === 0)
      return setError('Pick at least one passage with Like first.');
    if (p.mode === 'seed' && !chosenValue) return setError('Choose a tag or field value first.');
    setError('');
    saving.current = true;
    const done = (label: SavedLabel) => {
      p.onOpenChange(false);
      p.onSaved(label);
    };
    const failed = (e: unknown) => {
      saving.current = false;
      setError(e instanceof Error && e.message ? e.message : 'The label could not be saved.');
    };
    if (p.mode === 'details' && p.label)
      patch
        .mutateAsync({ id: p.label.id, fields: { name: nm, description: description.trim() } })
        .then(done)
        .catch(failed);
    else
      create
        .mutateAsync({
          dbId: p.dbId,
          body: {
            name: nm,
            description: description.trim(),
            ...(p.mode === 'examples'
              ? { like: [...(p.like ?? [])], unlike: [...(p.unlike ?? [])] }
              : { seed: { field, value, others_as_counter: others } }),
          },
        })
        .then(done)
        .catch(failed);
  };

  const close = (o: boolean) => {
    if (!o && (saving.current || pending)) return;
    p.onOpenChange(o);
  };

  const title =
    p.mode === 'details'
      ? 'Rename label'
      : p.mode === 'seed'
        ? 'New label from a book tag'
        : 'Save as a label';
  const lead =
    p.mode === 'details'
      ? 'Change the name or description. Its examples stay as they are.'
      : p.mode === 'seed'
        ? 'Every passage of the books with the tag becomes an example. You can add and remove passages afterwards.'
        : `A label ranks every passage of this database by how much it is like your examples. It is saved with this database.`;

  return (
    <Dialog
      open={p.open}
      onOpenChange={close}
      title={title}
      description={lead}
      size="md"
      className="sp-lbl-dlg sp-obs-savedlg"
      footer={
        <>
          {error ? (
            <p
              className="sp-obs-notice sp-obs-notice--error sp-obs-savedlg__error"
              role="alert"
              data-testid="label-save-error"
            >
              {error}
            </p>
          ) : null}
          <Button variant="ghost" disabled={pending} onClick={() => close(false)}>
            Cancel
          </Button>
          <Button variant="primary" loading={pending} onClick={submit} data-testid="label-save">
            {p.mode === 'details' ? 'Save' : 'Save label'}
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
            maxLength={200}
            onChange={(e) => setName(e.target.value)}
            placeholder="Name this label"
            data-testid="label-name"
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
        {p.mode === 'examples' ? (
          <div className="sp-lbl-dlg__counts" data-testid="label-counts">
            <p>
              <strong>{plural(like, 'example')}</strong> ({'“'}like these{'”'}) and{' '}
              <strong>{plural(unlike, 'counter-example')}</strong> ({'“'}not these{'”'}).
            </p>
            {unlike === 0 ? (
              <p className="t-meta">
                Counter-examples make the label sharper: add a few with {'“'}Not like{'”'} on
                passages that are close but not what you mean.
              </p>
            ) : null}
            {like < 5 ? (
              <p className="t-meta">
                {like === 1 ? 'One example is' : `${like} examples are`} few: the ranking will be
                rough. Five or more on each side give a steadier one.
              </p>
            ) : null}
          </div>
        ) : null}
        {p.mode === 'seed' ? (
          <>
            {fields.length === 0 ? (
              <p className="t-meta" data-testid="label-seed-empty">
                No source in this database has a tag or a field with values to start from. Add tags
                on the Sources screen first.
              </p>
            ) : (
              <>
                <div className="sp-obs-form__field">
                  <span>Source field</span>
                  <Select
                    label="Source field"
                    size="md"
                    wrap
                    value={field}
                    placeholder="Choose a field"
                    options={fields.map((f) => ({ value: f.key, label: f.label }))}
                    onValueChange={(v) => {
                      setField(v);
                      setValue(NONE);
                    }}
                  />
                </div>
                <div className="sp-obs-form__field">
                  <span>Value</span>
                  <Select
                    label="Value"
                    size="md"
                    wrap
                    value={value}
                    placeholder="Choose a value"
                    disabled={!chosen}
                    options={(chosen?.values ?? []).map((v) => ({
                      value: v.value,
                      label: v.label,
                      description: `${plural(v.sources, 'book')}, ${plural(v.passages, 'passage')}`,
                    }))}
                    onValueChange={setValue}
                  />
                </div>
                <Switch
                  className="sp-lbl-dlg__switch"
                  label="Use the other books as counter-examples"
                  description="They tell the label what it is not."
                  checked={others}
                  onCheckedChange={setOthers}
                />
              </>
            )}
            <p className="t-meta sp-lbl-dlg__note" data-testid="label-seed-note">
              {SEED_NOTE}
            </p>
          </>
        ) : null}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
