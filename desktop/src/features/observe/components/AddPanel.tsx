import { useEffect, useMemo, useState } from 'react';
import { useGroup, useSources } from '../../../api/queries';
import type { Database, Group, Hit, QuerySpec } from '../../../api/types';
import { Button, Segmented, Select, Sheet, Skeleton, Switch, toast } from '../../../ui';
import { useAddCell, useObserveQuery } from '../api';
import { MAX_CELLS, indexOfDuplicate, letter, type CellConfig } from '../lib/compare';
import { firstWords, friendlyQuery, pageText, plural } from '../lib/format';
import { useDebounced } from '../lib/hooks';
import { groupMeta, shortQuery } from '../lib/names';
import { analyze, display, parseAny } from '../lib/query';
import { useObserveStore } from '../store';

type Source = 'current' | 'group' | 'query';

export const QUERY_PLACEHOLDER =
  'A word, a phrase, sea + storm − calm, sea & grief, or calm <-> violent';

/** Kinds that have no one-line text form: a copy keeps the query as it was and shows it read-only. */
const FIXED_KINDS = ['examples', 'contrast', 'surprise', 'bridge'];
const PREVIEW_N = 5;

export interface AddPanelProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  databases: readonly Database[];
  groups: readonly Group[];
  /** The database Observe is open on; "New query" starts there. */
  currentDbId?: string;
  /** Opens with this cell's settings filled in ("Duplicate with one parameter changed"). */
  initial?: CellConfig;
}

/** The side panel for putting cells on the board: the current results, saved groups (several at once), or a new query. */
export function AddPanel({
  open,
  onOpenChange,
  databases,
  groups,
  currentDbId,
  initial,
}: AddPanelProps) {
  const cells = useObserveStore((s) => s.cells);
  const current = useObserveStore((s) => s.current);
  const add = useAddCell();
  const sources = useSources();
  const titles = useMemo(() => {
    const t: Record<string, string> = {};
    for (const s of sources.data ?? []) t[s.id] = s.title;
    return t;
  }, [sources.data]);
  /** The query being duplicated, when it cannot be typed (Like these, Contrast, Surprise). */
  const [fixed, setFixed] = useState<QuerySpec | null>(null);

  const [source, setSource] = useState<Source>('query');
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [dbId, setDbId] = useState('');
  const [query, setQuery] = useState('');
  /** The cell being duplicated was arithmetic: its text stays arithmetic even when it is a single term. */
  const [keepArithmetic, setKeepArithmetic] = useState(false);
  const [topN, setTopN] = useState('10');
  const [perSource, setPerSource] = useState(false);
  const [diversify, setDiversify] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    setProblems([]);
    setBusy(false);
    const startDb = current?.cfg.kind === 'query' ? current.cfg.db_id : undefined;
    setDbId(
      initial?.kind === 'query'
        ? initial.db_id
        : (currentDbId ?? startDb ?? databases[0]?.id ?? ''),
    );
    const fixedSpec =
      initial?.kind === 'query' && FIXED_KINDS.includes(initial.spec.kind) ? initial.spec : null;
    setFixed(fixedSpec);
    setQuery(
      initial?.kind === 'query' && !fixedSpec ? display(initial.spec).replace(/^"|"$/g, '') : '',
    );
    setKeepArithmetic(initial?.kind === 'query' && initial.spec.kind === 'arithmetic');
    setTopN(String(initial?.kind === 'query' ? initial.top_n : 10));
    setPerSource(initial?.kind === 'query' ? initial.per_source : false);
    setDiversify(initial?.kind === 'query' ? Boolean(initial.diversify) : false);
    setGroupIds(initial?.kind === 'group' ? [initial.group_id] : []);
    setSource(
      initial ? (initial.kind === 'group' ? 'group' : 'query') : current ? 'current' : 'query',
    );
  }, [open]);

  const remaining = MAX_CELLS - cells.length;
  const dbTitle = (id: string) => databases.find((d) => d.id === id)?.title ?? id;
  const dupLetter = (cfg: CellConfig) => {
    const i = indexOfDuplicate(cells, cfg);
    return i >= 0 ? letter(i) : '';
  };

  // ---- what each source would add
  const queryCfg = useMemo(() => {
    const a = fixed
      ? { ok: true, spec: fixed, error: '' }
      : query.trim() === ''
        ? null
        : keepArithmetic
          ? analyze(query, 'arithmetic')
          : parseAny(query);
    if (!a) return { cfg: null, error: '' };
    if (!a.ok || !a.spec) return { cfg: null, error: a.error };
    if (!dbId) return { cfg: null, error: 'Choose a database.' };
    const n = Math.min(Math.max(parseInt(topN, 10) || 10, 1), 100);
    return {
      cfg: {
        kind: 'query',
        db_id: dbId,
        spec: a.spec,
        top_n: n,
        per_source: perSource,
        ...(diversify ? { diversify: true } : {}),
      } as CellConfig,
      error: '',
    };
  }, [query, dbId, topN, perSource, diversify, keepArithmetic, fixed]);

  const candidates: CellConfig[] =
    source === 'current'
      ? current
        ? [current.cfg]
        : []
      : source === 'group'
        ? groupIds.map((id) => ({ kind: 'group', group_id: id }) as CellConfig)
        : queryCfg.cfg
          ? [queryCfg.cfg]
          : [];
  const fresh = candidates.filter((c) => indexOfDuplicate(cells, c) < 0);
  const duplicates = candidates.filter((c) => indexOfDuplicate(cells, c) >= 0);

  const blocked = ((): string => {
    if (busy) return 'Adding…';
    if (remaining <= 0)
      return `The board is full (${MAX_CELLS} of ${MAX_CELLS}). Remove a cell to add another.`;
    if (source === 'current' && !current) return 'Run a query in Explore first.';
    if (source === 'group' && groupIds.length === 0) return 'Tick at least one saved group.';
    if (source === 'query' && queryCfg.error) return queryCfg.error;
    if (source === 'query' && !queryCfg.cfg) return 'Type a query to compare.';
    if (candidates.length > 0 && fresh.length === 0)
      return `Already on the board as cell ${dupLetter(candidates[0]!)}. Change something to add it again.`;
    if (fresh.length > remaining)
      return `Only ${plural(remaining, 'cell')} fit${remaining === 1 ? 's' : ''}. Untick ${fresh.length - remaining}.`;
    return '';
  })();

  const submit = async () => {
    if (blocked) return;
    setBusy(true);
    setProblems([]);
    let added = 0;
    const failed: string[] = [];
    for (const cfg of fresh) {
      const r = await add(cfg);
      if (r.ok) added++;
      else failed.push(r.error);
    }
    setBusy(false);
    const total = useObserveStore.getState().cells.length;
    if (added > 0)
      toast({
        title: `Added ${plural(added, 'cell')} to Compare (${total} of ${MAX_CELLS})`,
        tone: 'success',
      });
    if (failed.length === 0) onOpenChange(false);
    else setProblems(failed);
  };

  const previewCfg = candidates[candidates.length - 1] ?? null;
  const toggleGroup = (id: string) =>
    setGroupIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      modal={false}
      width={420}
      title={initial ? 'Duplicate with changes' : 'Add to compare'}
      description={
        <span data-testid="capacity">
          {cells.length} of {MAX_CELLS} cells on the board
        </span>
      }
      className="sp-obs-add"
      footer={
        <>
          <span className="sp-obs-add__why t-meta" data-testid="add-reason" role="status">
            {blocked && !busy ? blocked : ''}
          </span>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabledReason={blocked && !busy ? blocked : undefined}
            onClick={() => void submit()}
          >
            {fresh.length > 1 ? `Add ${fresh.length} cells` : initial ? 'Add copy' : 'Add cell'}
          </Button>
        </>
      }
    >
      <form
        className="sp-obs-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Segmented<Source>
          label="What to compare"
          value={source}
          onValueChange={setSource}
          options={[
            { value: 'current', label: 'Current results' },
            { value: 'group', label: 'Saved group' },
            { value: 'query', label: 'New query' },
          ]}
        />
        {source === 'current' ? (
          current ? (
            <p data-testid="current-label">
              <strong>{current.label}</strong>
              <span className="t-meta">
                {' '}
                {'·'} {current.cfg.kind === 'query' ? dbTitle(current.cfg.db_id) : 'Saved group'}
              </span>
            </p>
          ) : (
            <p className="t-meta">
              There are no current results. Run a query in the explorer, or choose another source.
            </p>
          )
        ) : null}
        {source === 'group' ? (
          groups.length > 0 ? (
            <fieldset className="sp-obs-form__list">
              <legend>Saved groups. Tick as many as fit.</legend>
              <div className="sp-obs-form__scroll sp-obs-add__groups">
                {groups.map((g) => {
                  const on = groupIds.includes(g.id);
                  const dup = dupLetter({ kind: 'group', group_id: g.id });
                  const full = !on && groupIds.length >= remaining;
                  return (
                    <label
                      key={g.id}
                      className="sp-obs-check sp-obs-add__group"
                      title={`${g.name}\n${friendlyQuery(g.query_text)}`}
                    >
                      <input
                        type="checkbox"
                        checked={on}
                        disabled={Boolean(dup) || full}
                        onChange={() => toggleGroup(g.id)}
                      />
                      <span className="sp-obs-add__gtext">
                        <strong>{g.name}</strong>
                        <span className="t-meta">
                          {dup ? `On the board as cell ${dup}` : groupMeta(g, databases)}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          ) : (
            <p className="t-meta">No saved groups yet. Save one from the explorer first.</p>
          )
        ) : null}
        {source === 'query' ? (
          <>
            <div className="sp-obs-form__field">
              <span id="add-db-label">Database</span>
              <Select
                wrap
                label="Database"
                value={dbId}
                placeholder="Choose a database"
                options={databases.map((d) => ({
                  value: d.id,
                  label: d.title,
                  description: `${d.model} · ${plural(d.chunk_count, 'passage')}`,
                }))}
                onValueChange={setDbId}
              />
            </div>
            {fixed ? (
              <div className="sp-obs-form__field" data-testid="add-fixed-query">
                <span>Query</span>
                <p className="sp-obs-input sp-obs-input--static">{display(fixed, titles)}</p>
                <span className="t-meta">
                  This kind of search is set up in the explorer. The copy keeps it as it is.{' '}
                  <Button size="sm" variant="ghost" onClick={() => setFixed(null)}>
                    Write a different query
                  </Button>
                </span>
              </div>
            ) : (
              <label className="sp-obs-form__field">
                <span>Query</span>
                <input
                  className="sp-obs-input"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    if (e.target.value.trim() === '') setKeepArithmetic(false);
                  }}
                  placeholder={QUERY_PLACEHOLDER}
                  data-autofocus
                />
                <span className="t-meta">
                  Axis: calm &lt;-&gt; violent (or {'↔'}). Arithmetic: sea + storm {'−'} calm. Both:
                  sea &amp; grief.
                </span>
              </label>
            )}
            <div className="sp-obs-form__inline">
              <label className="sp-obs-form__field sp-obs-form__field--n">
                <span>Passages</span>
                <input
                  className="sp-obs-input"
                  type="number"
                  min={1}
                  max={100}
                  value={topN}
                  onChange={(e) => setTopN(e.target.value)}
                />
              </label>
              <Switch label="Per source" checked={perSource} onCheckedChange={setPerSource} />
              <Switch label="Spread out" checked={diversify} onCheckedChange={setDiversify} />
            </div>
            {queryCfg.error ? (
              <p className="sp-obs-notice sp-obs-notice--error" role="alert">
                {queryCfg.error}
              </p>
            ) : null}
          </>
        ) : null}
        {duplicates.length > 0 && source !== 'group' ? (
          <p className="sp-obs-notice" role="status" data-testid="duplicate-note">
            This is already on the board as cell {dupLetter(duplicates[0]!)}.
          </p>
        ) : null}
        {problems.map((p) => (
          <p
            key={p}
            className="sp-obs-notice sp-obs-notice--error"
            role="alert"
            data-testid="compare-error"
          >
            {p}
          </p>
        ))}
        <Preview cfg={previewCfg} />
        <button type="submit" hidden />
      </form>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------------------------- preview

function Preview({ cfg }: { cfg: CellConfig | null }) {
  return (
    <section className="sp-obs-add__preview" aria-label="Preview" data-testid="add-preview">
      <h3 className="t-label">Preview: top {PREVIEW_N} passages</h3>
      {!cfg ? (
        <p className="t-meta">Choose what to compare to see its passages here.</p>
      ) : cfg.kind === 'group' ? (
        <GroupPreview id={cfg.group_id} />
      ) : (
        <QueryPreview cfg={cfg} />
      )}
    </section>
  );
}

function QueryPreview({ cfg }: { cfg: Extract<CellConfig, { kind: 'query' }> }) {
  const key = JSON.stringify([cfg.db_id, cfg.spec, cfg.per_source, cfg.diversify ?? false]);
  const settled = useDebounced(key, 350);
  const input =
    settled === key
      ? {
          query: cfg.spec,
          top_n: PREVIEW_N,
          per_source: cfg.per_source,
          ...(cfg.diversify ? { diversify: true } : {}),
        }
      : null;
  const run = useObserveQuery(cfg.db_id, input);
  if (run.isError)
    return <p className="t-meta">The preview could not be loaded: {run.error.message}</p>;
  if (!run.data || run.isPlaceholderData) return <Skeleton />;
  return <PreviewList hits={run.data.results.slice(0, PREVIEW_N)} />;
}

function GroupPreview({ id }: { id: string }) {
  const g = useGroup(id);
  if (g.isError) return <p className="t-meta">The preview could not be loaded.</p>;
  if (!g.data) return <Skeleton />;
  const hits = (g.data.members ?? []).filter((m) => !m.excluded).slice(0, PREVIEW_N);
  return (
    <>
      <p className="t-meta">
        {g.data.name} {'·'} {shortQuery(friendlyQuery(g.data.query_text), 8)}
      </p>
      <PreviewList hits={hits} />
    </>
  );
}

function PreviewList({ hits }: { hits: readonly Hit[] }) {
  if (hits.length === 0) return <p className="t-meta">No passages.</p>;
  return (
    <ol className="sp-obs-add__hits" data-testid="preview-hits">
      {hits.map((h) => (
        <li key={h.chunk_id}>
          <span className="sp-obs-add__hmeta">
            #{h.rank} {'·'} {h.source_title}
            {pageText(h) ? ` · ${pageText(h)}` : ''}
          </span>
          <span className="sp-obs-add__htext">{firstWords(h.text, 28)}</span>
        </li>
      ))}
    </ol>
  );
}
