import { friendlyQuery } from '../../observe/lib/format';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Badge, Button, EmptyState, ErrorState, Icon, Skeleton } from '../../../ui';
import type { Change, Group, GroupMember, LexiconOut, Mark } from '../deps';
import { useChunkContext } from '../api';
import { PassageText } from '../effects';
import type { PassageEffect, RenderContext } from '../effects';
import { computeHighlights } from '../lib/highlights';
import type { Hover, PassageExtras } from '../lib/highlights';

export interface PassageFocus {
  chunk_id: string;
  start: number;
  end: number;
  nonce: number;
  /** Also open the card with its surrounding passages (a right-click on a swapped word asks for this). */
  expand?: boolean;
}

export interface PassagesPanelProps {
  group: Group | undefined;
  loading: boolean;
  /** The group failed to load: say so, with a Retry, instead of an endless skeleton. */
  error?: boolean;
  onRetry?: () => void;
  lexicon: LexiconOut['lexicon'] | undefined;
  marks: readonly Mark[];
  changes: readonly Change[];
  hover: Hover | null;
  /** Forms of a pinned lemma and the stretches that match a selected structure (nothing else changes in the passages). */
  extras?: PassageExtras | null;
  /** The structure line for the selection, drawn at the top of the panel where its matches are lit. */
  status?: ReactNode;
  effect: PassageEffect;
  context: RenderContext;
  /** A source span to mark and scroll to (a swap just came from it, or a history entry was picked). */
  focus: PassageFocus | null;
  onChooseGroup: () => void;
}

function Card({
  m,
  highlights,
  effect,
  context,
  expanded,
  onToggle,
}: {
  m: GroupMember;
  highlights: ReturnType<typeof computeHighlights> extends Map<string, infer H> ? H : never;
  effect: PassageEffect;
  context: RenderContext;
  expanded: boolean;
  onToggle: () => void;
}) {
  const ctx = useChunkContext(m.chunk_id, expanded);
  const page = m.page_start !== null ? `Page ${m.page_start}` : null;
  const text = m.text.replace(/\s+$/, '');
  return (
    <article
      id={`cmp-card-${m.chunk_id}`}
      className="cmp-card"
      data-expanded={expanded || undefined}
      aria-label={`${m.source_title}, passage ${m.rank}`}
    >
      <button
        type="button"
        className="cmp-card__head"
        aria-expanded={expanded}
        onClick={onToggle}
        title="Show the surrounding passages"
      >
        <span className="cmp-card__src">
          {m.source_title} <span className="cmp-card__rank">#{m.rank}</span>
        </span>
        <span className="cmp-card__meta">
          {page ? `${page} · ` : ''}
          {m.score.toFixed(4)}
        </span>
        <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={16} />
      </button>
      <p className="cmp-card__text">
        <PassageText text={text} highlights={highlights} effect={effect} context={context} />
      </p>
      {expanded ? (
        <div className="cmp-card__ctx">
          {ctx.isPending ? <Skeleton style={{ height: 40 }} /> : null}
          {ctx.error ? (
            <p className="cmp-card__note">Couldn’t load the surrounding passages.</p>
          ) : null}
          {ctx.data ? (
            <>
              {ctx.data.before ? (
                <div>
                  <h4 className="cmp-card__cap">Before this passage</h4>
                  <p>{ctx.data.before.text}</p>
                </div>
              ) : null}
              {ctx.data.after ? (
                <div>
                  <h4 className="cmp-card__cap">After this passage</h4>
                  <p>{ctx.data.after.text}</p>
                </div>
              ) : null}
              {!ctx.data.before && !ctx.data.after ? (
                <p className="cmp-card__note">No neighbouring passages.</p>
              ) : null}
              {m.authors.length ? (
                <p className="cmp-card__note">By {m.authors.join(', ')}</p>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

/** The group's passages, in saved rank order, with the source words of every swap marked in the passage theme. */
export function PassagesPanel({
  group,
  loading,
  error,
  onRetry,
  lexicon,
  marks,
  changes,
  hover,
  extras,
  status,
  effect,
  context,
  focus,
  onChooseGroup,
}: PassagesPanelProps) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const members = useMemo(() => (group?.members ?? []).filter((m) => !m.excluded), [group]);
  const per = useMemo(
    () =>
      computeHighlights({
        chunkIds: members.map((m) => m.chunk_id),
        hover,
        lexicon,
        marks,
        changes,
        theme: effect.theme,
        trailLength: effect.trail,
        focus,
        extras,
      }),
    [members, hover, extras, lexicon, marks, changes, effect.theme, effect.trail, focus],
  );
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focus?.expand) return;
    setOpen((o) => (o.has(focus.chunk_id) ? o : new Set(o).add(focus.chunk_id)));
  }, [focus?.nonce]);
  useEffect(() => {
    if (!focus) return;
    const el = list.current?.querySelector<HTMLElement>(`#cmp-card-${CSS.escape(focus.chunk_id)}`);
    if (el && typeof el.scrollIntoView === 'function')
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [focus]);

  if (error && !group) {
    return (
      <div className="cmp-passages">
        <ErrorState
          title="The passages did not load"
          message="The paragraph group could not be opened."
          onRetry={onRetry}
        />
      </div>
    );
  }
  if (loading) {
    return (
      <div className="cmp-passages" aria-busy="true">
        <Skeleton style={{ height: 24, width: '60%' }} />
        <Skeleton style={{ height: 96 }} />
        <Skeleton style={{ height: 96 }} />
      </div>
    );
  }
  if (!group) {
    return (
      <div className="cmp-passages">
        <EmptyState
          compact
          illustration="orbit"
          title="No paragraph group chosen"
          description="Words you swap in come from the group’s passages."
          actions={
            <Button variant="accent" onClick={onChooseGroup}>
              Choose a paragraph group
            </Button>
          }
        />
      </div>
    );
  }
  return (
    <div className="cmp-passages">
      <div className="cmp-passages__head">
        <Badge tone="neutral" title={`Query: ${friendlyQuery(group.query_text)}`}>
          Query: {friendlyQuery(group.query_text)}
        </Badge>
        <Badge tone="neutral" title={`Model: ${group.model}`}>
          Model: {group.model}
        </Badge>
      </div>
      {status}
      <div className="cmp-passages__list" ref={list}>
        {members.length === 0 ? (
          <p className="cmp-card__note">This group has no passages.</p>
        ) : null}
        {members.map((m) => (
          <Card
            key={m.chunk_id}
            m={m}
            highlights={per.get(m.chunk_id) ?? []}
            effect={effect}
            context={context}
            expanded={open.has(m.chunk_id)}
            onToggle={() =>
              setOpen((s) => {
                const n = new Set(s);
                if (n.has(m.chunk_id)) n.delete(m.chunk_id);
                else n.add(m.chunk_id);
                return n;
              })
            }
          />
        ))}
      </div>
    </div>
  );
}

export interface SourcePassageCardProps {
  member: GroupMember;
  lexicon: LexiconOut['lexicon'] | undefined;
  marks: readonly Mark[];
  changes: readonly Change[];
  effect: PassageEffect;
  context: RenderContext;
  focus: PassageFocus | null;
}

/**
 * The same card as in the passages list, on its own and open: the word inside its source passage, with the
 * surrounding passages. Focus mode has no side pane, so the word panel carries it.
 */
export function SourcePassageCard({
  member,
  lexicon,
  marks,
  changes,
  effect,
  context,
  focus,
}: SourcePassageCardProps) {
  const [expanded, setExpanded] = useState(true);
  const highlights = useMemo(
    () =>
      computeHighlights({
        chunkIds: [member.chunk_id],
        hover: null,
        lexicon,
        marks,
        changes,
        theme: effect.theme,
        trailLength: effect.trail,
        focus,
      }).get(member.chunk_id) ?? [],
    [member.chunk_id, lexicon, marks, changes, effect.theme, effect.trail, focus],
  );
  return (
    <Card
      m={member}
      highlights={highlights}
      effect={effect}
      context={context}
      expanded={expanded}
      onToggle={() => setExpanded((e) => !e)}
    />
  );
}
