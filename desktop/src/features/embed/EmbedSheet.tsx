import { useEffect, useMemo, useState } from 'react';
import { Button, Segmented, Select, SearchField, StatusBadge, toast } from '../../ui';
import {
  useAddToDatabase,
  useCollections,
  useCreateDatabase,
  useDatabases,
  useEstimate,
  useModels,
  useSources,
} from '../../api/queries';
import type { Chunking } from '../../api/types';
import { Sheet } from '../../ui';
import { plural } from '../library/format';
import { useHostClaim } from '../library/hosts';
import { trackJob } from '../library/shell-adapter';
import { useEmbedStore } from './store';
import type { EmbedSeed } from './store';
import { OLLAMA_DOWN, chunkingLabel, describeEstimate, validateEmbed } from './plan';
import { OllamaDown, isOllamaDown } from './OllamaDown';
import { BuildOptionsFields } from './BuildOptionsFields';
import { anyOption, buildOptions, describeCost, optionsSummary } from './options';
import { PassagePreviewHost, openPassagePreview } from '../passages';
import type { EmbedPlan } from './plan';

const LAST_KEY = 'speculate.embed.last';

function loadLast(): { model: string; mode: 'paragraph' | 'sentences'; size: number } {
  try {
    const v = JSON.parse(localStorage.getItem(LAST_KEY) ?? 'null') as {
      model?: string;
      mode?: string;
      size?: number;
    } | null;
    return {
      model: v?.model ?? '',
      mode: v?.mode === 'sentences' ? 'sentences' : 'paragraph',
      size: Math.min(50, Math.max(1, Number(v?.size) || 3)),
    };
  } catch {
    return { model: '', mode: 'paragraph', size: 3 };
  }
}

const STEPS = ['Texts', 'Model and passages', 'Review'] as const;

export interface EmbedSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  seed: EmbedSeed;
}

/** The embed flow as a three-step sheet: texts, model and chunking, review. */
export function EmbedSheet({ open, onOpenChange, seed }: EmbedSheetProps) {
  const sources = useSources();
  const collections = useCollections();
  const databases = useDatabases();
  const models = useModels();
  const create = useCreateDatabase();
  const addTo = useAddToDatabase();

  const [step, setStep] = useState(0);
  const [plan, setPlan] = useState<EmbedPlan>({
    subject: 'sources',
    sourceIds: [],
    collectionId: '',
    target: 'new',
    existingDbId: '',
    title: '',
    model: '',
    mode: 'paragraph',
    size: 3,
    hideNames: false,
    clustering: false,
  });
  const [titleTouched, setTitleTouched] = useState(false);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const allSources = sources.data ?? [];
  const allCollections = collections.data ?? [];
  const allDbs = databases.data ?? [];
  const available = (models.data?.models ?? []).filter((m) => m.available);
  const sourceDbs = allDbs.filter((d) => d.kind === 'sources');

  // Reset whenever the sheet opens with a seed.
  useEffect(() => {
    if (!open) return;
    const last = loadLast();
    const subject = seed.subject ?? (seed.collectionId ? 'collection' : 'sources');
    setStep(seed.allowPick || (subject === 'sources' && !seed.sourceIds?.length) ? 0 : 1);
    setFilter('');
    setError(null);
    setTitleTouched(false);
    setPlan({
      subject,
      sourceIds: [...(seed.sourceIds ?? [])],
      collectionId: seed.collectionId ?? '',
      target: seed.existingDbId ? 'existing' : 'new',
      existingDbId: seed.existingDbId ?? '',
      title: '',
      model: last.model,
      mode: last.mode,
      size: last.size,
      hideNames: false,
      clustering: false,
    });
    // seed identity changes per open
  }, [open, seed]);

  // Model default once the list is known.
  useEffect(() => {
    if (!open || available.length === 0) return;
    setPlan((p) =>
      available.some((m) => m.name === p.model) ? p : { ...p, model: available[0]!.name },
    );
  }, [open, available.map((m) => m.name).join('|')]);

  // Suggested name: the one source's title, or the collection's name.
  const suggested = useMemo(() => {
    if (plan.subject === 'collection')
      return allCollections.find((c) => c.id === plan.collectionId)?.name ?? '';
    if (plan.sourceIds.length === 1)
      return allSources.find((s) => s.id === plan.sourceIds[0])?.title ?? '';
    return '';
  }, [plan.subject, plan.collectionId, plan.sourceIds, allCollections, allSources]);
  useEffect(() => {
    if (!titleTouched) setPlan((p) => (p.title === suggested ? p : { ...p, title: suggested }));
  }, [suggested, titleTouched]);

  const chosen = allSources.filter((s) => plan.sourceIds.includes(s.id));
  const collection = allCollections.find((c) => c.id === plan.collectionId);
  const existing = sourceDbs.find((d) => d.id === plan.existingDbId);
  const canAddExisting = plan.subject === 'sources' && sourceDbs.length > 0;
  const errors = validateEmbed(plan, {
    models: available.map((m) => m.name),
    clusteringModels: models.isSuccess
      ? available.filter((m) => m.clustering).map((m) => m.name)
      : undefined,
    sourceDbIds: sourceDbs.map((d) => d.id),
    // Only "Ollama is off" blocks here; a missing model is reported by the model check itself.
    healthy: models.isSuccess ? !isOllamaDown(models.data) : undefined,
  });
  const stepErrors = (n: number): string[] =>
    n === 0
      ? errors.filter((e) => e.step === 0).map((e) => e.message)
      : n === 1
        ? errors.filter((e) => e.step === 1).map((e) => e.message)
        : errors.map((e) => e.message);

  const members = plan.subject === 'collection' ? (collection?.sources ?? []) : chosen;
  const chunking: Chunking =
    plan.target === 'existing' && existing
      ? existing.chunking
      : plan.mode === 'paragraph'
        ? { mode: 'paragraph' }
        : { mode: 'sentences', size: plan.size };
  // The options apply to a new database; adding to an existing one always follows how it was built.
  const options =
    plan.target === 'existing'
      ? buildOptions(existing)
      : { hide_names: plan.hideNames, clustering: plan.clustering };
  const estimate = useEstimate(
    members.map((s) => s.id),
    chunking,
    existing?.model ?? plan.model,
    open && step === 2,
    anyOption(options) ? options : undefined,
  );
  const modelInfo = (models.data?.models ?? []).find(
    (m) => m.name === (existing?.model ?? plan.model),
  );
  const healthy = models.data?.healthy ?? false;
  const ollamaDown = isOllamaDown(models.data);

  /** Opens the passage preview over this sheet. What it saves belongs to the sources; the passage size comes back here. */
  const previewPassages = () =>
    openPassagePreview({
      sourceIds: members.map((s) => s.id),
      chunking,
      model: existing?.model ?? plan.model,
      lockChunking: plan.target === 'existing',
      confirmLabel: 'Use these passages',
      onApply: ({ chunking: c }) => {
        if (plan.target === 'existing') return;
        setPlan((p) =>
          c.mode === 'paragraph'
            ? { ...p, mode: 'paragraph' }
            : { ...p, mode: 'sentences', size: c.size },
        );
      },
    });

  const submit = async () => {
    setError(null);
    setBusy(true);
    try {
      if (plan.target === 'existing') {
        const out = await addTo.mutateAsync({ id: plan.existingDbId, sourceIds: plan.sourceIds });
        trackJob(out.job.id);
      } else {
        const out = await create.mutateAsync({
          title: plan.title.trim(),
          model: plan.model,
          chunking,
          ...(anyOption(options) ? { options } : {}),
          ...(plan.subject === 'collection'
            ? { collection_id: plan.collectionId }
            : { source_ids: plan.sourceIds }),
        });
        trackJob(out.job.id);
        try {
          localStorage.setItem(
            LAST_KEY,
            JSON.stringify({ model: plan.model, mode: plan.mode, size: plan.size }),
          );
        } catch {
          /* ignore */
        }
      }
      toast({
        title: 'Embedding started',
        description: 'Progress shows on the database and in Jobs.',
        tone: 'success',
      });
      onOpenChange(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const next = () => {
    const errs = stepErrors(step);
    if (errs.length) {
      // Ollama being off already has its own message with Check again on this step; do not say it twice.
      setError(errs[0] === OLLAMA_DOWN ? null : (errs[0] ?? null));
      return;
    }
    setError(null);
    setStep((s) => Math.min(2, s + 1));
  };

  const filtered = allSources.filter((s) =>
    `${s.title} ${s.authors.join(' ')}`.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const toggleSource = (id: string) =>
    setPlan((p) => ({
      ...p,
      sourceIds: p.sourceIds.includes(id)
        ? p.sourceIds.filter((x) => x !== id)
        : [...p.sourceIds, id],
    }));

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      dirty={step > 0 || titleTouched || filter !== ''}
      busy={busy}
      title="Embed texts"
      description="Turn texts into a searchable database of passages."
      width={560}
      footer={
        <div className="lib-sheet__foot">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          {step > 0 ? (
            <Button
              variant="secondary"
              onClick={() => {
                setError(null);
                setStep(step - 1);
              }}
            >
              Back
            </Button>
          ) : null}
          {step < 2 ? (
            <Button variant="primary" iconRight="arrow-right" onClick={next}>
              Next
            </Button>
          ) : (
            <Button
              variant="primary"
              icon="databases"
              loading={busy}
              disabledReason={errors[0]?.message}
              onClick={() => void submit()}
            >
              Embed
            </Button>
          )}
        </div>
      }
    >
      <div className="lib-sheet" data-testid="embed-sheet">
        <ol className="lib-steps" aria-label="Steps">
          {STEPS.map((label, i) => (
            <li key={label} aria-current={i === step ? 'step' : undefined} data-done={i < step}>
              {i + 1}. {label}
            </li>
          ))}
        </ol>

        {step === 0 ? (
          <div className="lib-sheet" data-testid="embed-step-texts">
            {seed.allowPick ? (
              <Segmented
                label="What to embed"
                value={plan.subject}
                onValueChange={(v) =>
                  setPlan((p) => ({
                    ...p,
                    subject: v,
                    target: v === 'collection' ? 'new' : p.target,
                  }))
                }
                options={[
                  { value: 'sources', label: 'Source texts' },
                  { value: 'collection', label: 'A collection' },
                ]}
              />
            ) : null}
            {plan.subject === 'sources' ? (
              <>
                <SearchField
                  size="sm"
                  label="Search source texts"
                  value={filter}
                  onValueChange={setFilter}
                  placeholder="Search source texts"
                  bindShortcut={false}
                />
                <ul className="lib-pick" aria-label="Source texts">
                  {filtered.map((s) => (
                    <li key={s.id}>
                      <label>
                        <input
                          type="checkbox"
                          checked={plan.sourceIds.includes(s.id)}
                          onChange={() => toggleSource(s.id)}
                        />
                        <span className="lib-grow lib-ellipsis" title={s.title}>
                          {s.title}
                        </span>
                        <span className="t-meta" title={s.authors.join(', ')}>
                          {s.authors.join(', ')}
                        </span>
                      </label>
                    </li>
                  ))}
                  {filtered.length === 0 ? (
                    <li className="t-meta">No source texts match.</li>
                  ) : null}
                </ul>
                <p className="t-meta" aria-live="polite">
                  {plural(plan.sourceIds.length, 'source text')} chosen
                </p>
              </>
            ) : (
              <ul className="lib-pick" aria-label="Collections">
                {allCollections.map((c) => (
                  <li key={c.id}>
                    <label>
                      <input
                        type="radio"
                        name="embed-collection"
                        checked={plan.collectionId === c.id}
                        onChange={() => setPlan((p) => ({ ...p, collectionId: c.id }))}
                      />
                      <span className="lib-grow lib-ellipsis" title={c.name}>
                        {c.name}
                      </span>
                      <span className="t-meta">{plural(c.member_count, 'text')}</span>
                    </label>
                  </li>
                ))}
                {allCollections.length === 0 ? (
                  <li className="t-meta">
                    No collections yet. Create one on the Collections screen.
                  </li>
                ) : null}
              </ul>
            )}
          </div>
        ) : null}

        {step === 1 ? (
          <div className="lib-sheet" data-testid="embed-step-model">
            {models.isSuccess && ollamaDown ? (
              <div data-testid="embed-ollama-down">
                <OllamaDown />
              </div>
            ) : null}
            {plan.subject === 'sources' ? (
              <div className="lib-field">
                <span className="t-label">Where should the passages go?</span>
                <Segmented
                  label="Destination"
                  value={plan.target}
                  onValueChange={(v) =>
                    setPlan((p) => ({
                      ...p,
                      target: v,
                      existingDbId:
                        v === 'existing'
                          ? p.existingDbId || sourceDbs[0]?.id || ''
                          : p.existingDbId,
                    }))
                  }
                  options={[
                    { value: 'new', label: 'New database' },
                    {
                      value: 'existing',
                      label: 'Add to existing',
                    },
                  ]}
                />
                {!canAddExisting ? (
                  <p className="t-meta">
                    There is no database of loose source texts to add to yet.
                  </p>
                ) : null}
              </div>
            ) : (
              <p className="t-meta">
                A collection becomes its own database. Later changes to the collection are added
                with Embed changes.
              </p>
            )}

            {plan.target === 'existing' ? (
              <div className="lib-field">
                <span className="t-label">Database</span>
                <Select
                  label="Database to add to"
                  value={plan.existingDbId}
                  onValueChange={(v) => setPlan((p) => ({ ...p, existingDbId: v }))}
                  options={sourceDbs.map((d) => ({ value: d.id, label: d.title }))}
                  placeholder="Choose a database"
                />
                {existing ? (
                  <p className="t-meta">
                    {existing.model} · {chunkingLabel(existing.chunking)} ·{' '}
                    {plural(existing.chunk_count, 'passage')}
                    {anyOption(buildOptions(existing))
                      ? ` · ${optionsSummary(buildOptions(existing))}`
                      : ''}
                    . The model, passage size and build options are fixed for this database.
                  </p>
                ) : null}
              </div>
            ) : (
              <>
                <div className="lib-field">
                  <label className="t-label" htmlFor="embed-title">
                    Database name
                  </label>
                  <input
                    id="embed-title"
                    className="lib-input lib-input--lg"
                    value={plan.title}
                    placeholder="Name this database"
                    onChange={(e) => {
                      setTitleTouched(true);
                      setPlan((p) => ({ ...p, title: e.target.value }));
                    }}
                  />
                </div>
                <div className="lib-field">
                  <span className="t-label">Embedding model</span>
                  {available.length === 0 ? (
                    ollamaDown ? null : (
                      <div className="lib-banner" role="status">
                        <p>
                          No embedding models were found. Install one in Ollama (see Settings,
                          Models), then check again.
                        </p>
                        <div className="lib-ollama__actions">
                          <Button
                            size="sm"
                            variant="secondary"
                            icon="refresh"
                            loading={models.isFetching}
                            onClick={() => void models.refetch()}
                          >
                            Check again
                          </Button>
                        </div>
                      </div>
                    )
                  ) : (
                    <Select
                      label="Embedding model"
                      value={plan.model}
                      onValueChange={(v) =>
                        setPlan((p) => ({
                          ...p,
                          model: v,
                          clustering:
                            p.clustering &&
                            Boolean(available.find((m) => m.name === v)?.clustering),
                        }))
                      }
                      options={available.map((m) => ({
                        value: m.name,
                        label: `${m.name} · ${m.dimension}-dim`,
                      }))}
                    />
                  )}
                </div>
                <div className="lib-field">
                  <span className="t-label">Passage size</span>
                  <div className="lib-pickrow">
                    <Segmented
                      label="Passage size"
                      value={plan.mode}
                      onValueChange={(v) => setPlan((p) => ({ ...p, mode: v }))}
                      options={[
                        { value: 'paragraph', label: 'Paragraphs' },
                        { value: 'sentences', label: 'Sentence windows' },
                      ]}
                    />
                    {plan.mode === 'sentences' ? (
                      <>
                        <input
                          type="number"
                          className="lib-input"
                          style={{ width: 72 }}
                          min={1}
                          max={50}
                          aria-label="Sentences per passage"
                          value={plan.size}
                          onChange={(e) =>
                            setPlan((p) => ({
                              ...p,
                              size: Math.min(
                                50,
                                Math.max(1, Math.trunc(Number(e.target.value)) || 1),
                              ),
                            }))
                          }
                        />
                        <span className="t-meta">sentences</span>
                      </>
                    ) : null}
                  </div>
                </div>
                <BuildOptionsFields
                  value={{ hide_names: plan.hideNames, clustering: plan.clustering }}
                  clusteringAvailable={Boolean(modelInfo?.clustering)}
                  onChange={(o) =>
                    setPlan((p) => ({ ...p, hideNames: o.hide_names, clustering: o.clustering }))
                  }
                />
              </>
            )}
            {members.length > 0 ? (
              <div className="lib-bar">
                <Button
                  size="sm"
                  variant="ghost"
                  icon="eye"
                  data-testid="embed-preview-passages"
                  onClick={previewPassages}
                >
                  Preview the passages…
                </Button>
                <span className="t-meta">
                  Read them, and leave out what is not the story, before anything is embedded.
                </span>
              </div>
            ) : null}
          </div>
        ) : null}

        {step === 2 ? (
          <div className="lib-sheet" data-testid="embed-step-review">
            <dl className="lib-review">
              <ReviewRow label="Texts">
                {plan.subject === 'collection'
                  ? `Collection “${collection?.name ?? ''}” (${plural(members.length, 'text')})`
                  : `${plural(members.length, 'source text')}${
                      chosen.length
                        ? `: ${chosen
                            .slice(0, 3)
                            .map((s) => s.title)
                            .join(
                              ', ',
                            )}${chosen.length > 3 ? ` and ${chosen.length - 3} more` : ''}`
                        : ''
                    }`}
              </ReviewRow>
              <ReviewRow label="Destination">
                {plan.target === 'existing'
                  ? `Add to “${existing?.title ?? ''}”`
                  : `New database “${plan.title.trim()}”`}
              </ReviewRow>
              <ReviewRow label="Model">
                {existing?.model ?? plan.model}
                {modelInfo ? ` · ${modelInfo.dimension}-dim` : ''}
              </ReviewRow>
              <ReviewRow label="Passage size">{chunkingLabel(chunking)}</ReviewRow>
              <ReviewRow label="Build options">{optionsSummary(options)}</ReviewRow>
              <ReviewRow label="Passages">
                <Button
                  size="sm"
                  variant="ghost"
                  icon="eye"
                  data-testid="embed-review-preview"
                  onClick={previewPassages}
                >
                  Preview the passages…
                </Button>
              </ReviewRow>
              <ReviewRow label="Estimate">
                {estimate.data
                  ? describeEstimate(estimate.data)
                  : estimate.isError
                    ? 'Could not be counted'
                    : members.length === 0
                      ? 'Nothing chosen'
                      : 'Counting the text…'}
              </ReviewRow>
              {describeCost(estimate.data, options) ? (
                <ReviewRow label="Cost">
                  <span data-testid="embed-cost">{describeCost(estimate.data, options)}</span>
                </ReviewRow>
              ) : null}
              <ReviewRow label="Model status">
                {healthy && modelInfo?.available ? (
                  <StatusBadge tone="success" label="Ready" />
                ) : (
                  <StatusBadge
                    tone="danger"
                    label={healthy ? 'Model unavailable' : 'Ollama isn’t running'}
                  />
                )}
              </ReviewRow>
            </dl>
            <p className="t-meta">
              Embedding runs in the background. You can keep working; progress appears on the
              database and in Jobs.
            </p>
          </div>
        ) : null}

        {error ? (
          <p className="lib-error" role="alert" data-testid="embed-error">
            {error}
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}

function ReviewRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="lib-kv">
      <dt className="t-meta">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** Mount in a screen (or the shell). Opens when openEmbed(seed) is called. */
export function EmbedHost() {
  const active = useHostClaim('embed');
  const { seed, close } = useEmbedStore();
  if (!active) return null;
  return (
    <>
      <EmbedSheet open={seed !== null} onOpenChange={(o) => !o && close()} seed={seed ?? {}} />
      <PassagePreviewHost />
    </>
  );
}
