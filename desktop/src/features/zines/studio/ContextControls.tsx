// The controls for Context frames, kept out of the toolbar file so that file only mounts them.
//   Composition frame:  "Context" menu: what the frame shows (itself or its context), the Context frames it has (named by
//                       page, each selectable) and the two ways to add one (beside it, or on the facing page).
//   Context frame:      which composition it tells about (named by title and page), grouping (word, sentence, paragraph),
//                       where the rows line up, what each part looks like, and the effects over the composition's own.
//   Inspector note:     what a composition or Context frame is linked to, and how to follow it.
import { useMemo, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { Button, Popover, Segmented, Select, Slider, Switch, toast } from '../../../ui';
import { ApiError, unwrap, useApi } from '../../compose/deps';
import type { Variant } from '../../compose/deps';
import type {
  CompContextFrame,
  CompositionFrame,
  ContextView,
  Frame,
  PartStyle,
  Page,
} from '../model';
import { CONTEXT_VIEWS } from '../model';
import { CONTEXT_GROUPINGS, CONTEXT_PARTS } from '../contextDisplay';
import type { ContextGrouping, ContextPart } from '../contextDisplay';
import { contextsOf, findComposition, newContextFor } from '../contextLinks';
import { spreadFor } from '../spread';
import { qk } from '../../../api/queries/keys';
import { useFits, useDoc } from '../store';
import { useFrameVersion } from '../render/version';
import { linkedPlace } from '../render/ContextBody';
import { resolveVariantConfig } from '../render/variantEffects';
import { act } from './actions';
import { fitTextNow } from './fitNow';
import { BarPopover } from './FramePanels';
import { ColourPanel } from './ColourControl';
import { isInk } from '../model';
import type { Colour } from '../model';
import { FrameEffects } from './WordStyle';

const CITING = new Set(['cite_sup', 'cite_sub']);

/** True when the composition already draws citation numbers (cite_sup or cite_sub), from Compose or from the frame. */
export function showsCitations(
  variant: Parameters<typeof resolveVariantConfig>[0],
  comp: CompositionFrame,
): boolean {
  return CITING.has(
    String(resolveVariantConfig(variant, [comp.block?.effects, comp.effects]).marks.style),
  );
}

/** The views a person can choose: the sentence view is the replaced words grouped by sentence now. */
const VIEW_OPTIONS = CONTEXT_VIEWS.filter((v) => v.id !== 'sentences');

/** Every composition frame in the zine, to link a Context frame to. */
function useCompositions() {
  const pages = useDoc((s) => s.pages);
  return useMemo(
    () =>
      pages.flatMap((p, i) =>
        p.frames
          .filter((f): f is CompositionFrame => f.type === 'composition')
          .map((f) => ({ frame: f, pageIndex: i })),
      ),
    [pages],
  );
}

/** The titles of compositions (their variants' names), read through the same cache the frames draw from. */
function useVariantNames(ids: (string | null)[]): Map<string, string> {
  const api = useApi();
  const unique = useMemo(() => [...new Set(ids.filter((x): x is string => Boolean(x)))], [ids]);
  const results = useQueries({
    queries: unique.map((id) => ({
      queryKey: qk.variants.detail(id),
      queryFn: async ({ signal }: { signal?: AbortSignal }) =>
        unwrap(await api.getVariant(id, { signal })).variant as Variant,
      staleTime: 15_000,
      retry: (count: number, e: unknown) => !(e instanceof ApiError && e.status < 500) && count < 2,
    })),
  });
  const out = new Map<string, string>();
  unique.forEach((id, i) => {
    const name = results[i]?.data?.name;
    if (name) out.set(id, name);
  });
  return out;
}

/** "Rain pass · page 3": a composition frame named the way a person knows it. */
export function compositionLabel(
  c: { frame: CompositionFrame; pageIndex: number },
  names: ReadonlyMap<string, string>,
): string {
  const title =
    (c.frame.variant_id && names.get(c.frame.variant_id)) || c.frame.name || 'Composition';
  return `${title} · page ${c.pageIndex + 1}`;
}

/** The page a Context frame goes on: beside its composition, or on the facing page of the spread. */
export function facingIndex(pages: readonly Page[], pageIndex: number): number | null {
  const other = spreadFor(pageIndex, pages.length).find((i) => i !== pageIndex);
  return other ?? null;
}

/**
 * Put a Context frame beside a composition (same page) or on its facing page, and select it. It starts in the
 * composition's text style and size (when that page already has its Context, that one is selected instead), and the composition starts showing its citation numbers if it was not
 * (the numbers tie the two together), as one undo step with the new frame.
 */
export function addContextFor(
  comp: CompositionFrame,
  where: 'beside' | 'facing' = 'beside',
  variant?: Parameters<typeof resolveVariantConfig>[0],
): void {
  const s = useDoc.getState();
  const i = s.pages.findIndex((p) => p.frames.some((f) => f.id === comp.id));
  if (i < 0 || !s.zine) return;
  const target = where === 'facing' ? (facingIndex(s.pages, i) ?? i) : i;
  // a Context for this composition is already there: show it rather than stack a second one on top
  const existing = contextsOf(s.pages, comp.id).find((c) => c.pageIndex === target);
  if (existing) {
    s.select([existing.frame.id], target);
    toast({
      title: 'Already there',
      description: `This composition already has a Context on page ${target + 1}. It is selected.`,
    });
    return;
  }
  const size = useFits.getState().info[comp.id]?.size ?? comp.size;
  const wasOver = Boolean(useFits.getState().info[comp.id]?.overflow);
  const base = newContextFor(comp, { w: 1, h: 1 });
  const ctx: CompContextFrame = {
    ...base,
    size,
    // on the facing page the Context stands where the composition stands, so its rows are level with the words
    ...(target !== i ? { box: { ...comp.box } } : {}),
  };
  // the style the composition really draws in: Compose's own (the base) with the frame's edits on top
  const cites = showsCitations(variant, comp);
  s.commit(
    'Add context',
    (pages) =>
      pages.map((p, k) => {
        // only a composition that does not already draw citation numbers is changed; one that does keeps its own link to Compose
        const frames =
          k === i && !cites
            ? p.frames.map((f) =>
                f.id === comp.id && f.type === 'composition'
                  ? {
                      ...f,
                      effects: {
                        ...f.effects,
                        marks: { ...(f.effects.marks as object), style: 'cite_sup' },
                      },
                    }
                  : f,
              )
            : p.frames;
        if (k !== target) return frames === p.frames ? p : { ...p, frames };
        return {
          ...p,
          frames: [...frames, { ...ctx, z: p.frames.reduce((m, f) => Math.max(m, f.z), -1) + 1 }],
        };
      }),
    { select: [ctx.id], pageIndex: target },
  );
  if (!cites && !wasOver) tellIfPoemOverflows(comp.id);
}

/**
 * Numbering the changed words (what Add context does to a poem that did not cite them) takes room: the lines get taller
 * and the right margin narrower. When that pushes the poem past its frame, say so once it has been drawn again and offer
 * Fit text, as the overflow tab does; the frame's own size is left for the person to decide.
 */
function tellIfPoemOverflows(compId: string): void {
  window.setTimeout(() => {
    if (!useFits.getState().info[compId]?.overflow) return;
    const found = findComposition(useDoc.getState().pages, compId);
    if (!found) return;
    const poem = found.frame;
    toast({
      tone: 'warning',
      title: 'The poem no longer fits its frame',
      description: 'Numbering the changed words takes more room. Fit text shrinks the poem to fit.',
      action: {
        label: 'Fit text',
        onClick: () => {
          // the edit applies to the open page: the new Context's page is open, so go back to the poem first
          useDoc.getState().select([poem.id], found.pageIndex);
          fitTextNow(poem);
        },
      },
    });
  }, 300);
}

export function CompositionContextTools({ f }: { f: CompositionFrame }) {
  const pages = useDoc((s) => s.pages);
  const have = contextsOf(pages, f.id);
  const ver = useFrameVersion(f.variant_id, f.revision);
  const here = pages.findIndex((p) => p.frames.some((x) => x.id === f.id));
  const facing = here < 0 ? null : facingIndex(pages, here);
  return (
    <Popover
      label="Context of this composition"
      trigger={
        <Button
          size="sm"
          variant={f.shows === 'context' ? 'primary' : 'secondary'}
          data-no-select=""
          data-testid="context-menu-button"
          title={f.shows === 'context' ? 'This frame is showing its context' : 'Context'}
          aria-label={f.shows === 'context' ? 'Context (showing)' : 'Context'}
        >
          Context
        </Button>
      }
    >
      <div className="studio-pop studio-pop--frame zctx-pop" data-no-select="">
        <section className="zctx-pop__sec" aria-label="What this frame shows">
          <h3 className="zctx-pop__h">This frame shows</h3>
          <Segmented
            label="This frame shows"
            size="sm"
            value={f.shows}
            onValueChange={(v) =>
              act.update(
                { shows: v } as Partial<Frame>,
                v === 'context' ? 'Show context' : 'Show composition',
              )
            }
            options={[
              { value: 'composition', label: 'The composition' },
              { value: 'context', label: 'Its context' },
            ]}
          />
          {f.shows === 'context' ? (
            <Select
              label="Context of this frame"
              size="sm"
              value={f.context_view === 'sentences' ? 'replaced' : f.context_view}
              onValueChange={(v) =>
                act.update({ context_view: v as ContextView } as Partial<Frame>, 'Context view')
              }
              options={VIEW_OPTIONS.map((v) => ({
                value: v.id,
                label: v.label,
                description: v.hint,
              }))}
            />
          ) : null}
        </section>
        <section className="zctx-pop__sec" aria-label="Context frames">
          <h3 className="zctx-pop__h">Context frames</h3>
          {have.length ? (
            <ul className="zctx-pop__list">
              {have.map((c, n) => (
                <li key={c.frame.id}>
                  <button
                    type="button"
                    className="studio-link"
                    onClick={() => useDoc.getState().select([c.frame.id], c.pageIndex)}
                  >
                    Context {n + 1} · page {c.pageIndex + 1}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="studio-hint">
              None yet. This frame lists the words you replaced, level with where they stand in this
              composition.
            </p>
          )}
          <div className="zctx-pop__row">
            <Button
              size="sm"
              variant="secondary"
              disabled={!f.variant_id}
              title={
                f.variant_id ? 'Same page, next to the composition' : 'Choose a composition first'
              }
              onClick={() => addContextFor(f, 'beside', ver.latestVariant ?? ver.variant)}
              data-testid="add-context-beside"
            >
              Add beside
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!f.variant_id || facing === null}
              title={
                facing === null
                  ? 'This page has no facing page'
                  : `Page ${facing + 1}, level with this composition`
              }
              onClick={() => addContextFor(f, 'facing', ver.latestVariant ?? ver.variant)}
              data-testid="add-context-facing"
            >
              Add on facing page
            </Button>
          </div>
        </section>
      </div>
    </Popover>
  );
}

/** Link a Context frame to a composition. It adopts the composition's text size while it still has the default one. */
export function linkContext(f: CompContextFrame, compositionId: string | null): void {
  const found = findComposition(useDoc.getState().pages, compositionId);
  const size =
    found && f.size === 2.9
      ? (useFits.getState().info[found.frame.id]?.size ?? found.frame.size)
      : f.size;
  act.update(
    { composition_id: compositionId, size } as Partial<Frame>,
    'Link to composition',
    undefined,
    [f.id],
  );
}

/** A colour as one small swatch button; the picker opens in its own popover so the panel stays short. */
function ColourField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: Colour | null | undefined;
  onChange: (c: Colour | null) => void;
}) {
  const riso = useDoc((s) => s.zine?.riso);
  const shown = typeof value === 'string' ? value : null;
  return (
    <div className="zctx-look__row">
      <span className="studio-hint">{label}</span>
      <Popover
        label={label}
        trigger={
          <Button size="sm" variant="secondary" data-no-select="" aria-label={label}>
            <span
              className="zctx-swatch"
              style={shown ? { background: shown } : undefined}
              data-empty={shown || isInk(value) ? undefined : ''}
              aria-hidden="true"
            />
            {value ? (isInk(value) ? 'Ink' : 'Change') : riso?.enabled ? 'Choose ink' : 'Choose'}
          </Button>
        }
      >
        <div className="studio-pop" data-no-select="">
          <ColourPanel label={label} value={value} allowNone onChange={onChange} />
        </div>
      </Popover>
    </div>
  );
}

const BORDERS = ['none', 'solid', 'dashed', 'dotted', 'double'] as const;

/** One part's look: colour, background, size, weight; the number badge adds its box. */
function PartLook({ f, part }: { f: CompContextFrame; part: ContextPart }) {
  const style: PartStyle = f.part_styles[part] ?? {};
  const set = (patch: Partial<PartStyle>, label: string) =>
    act.update(
      (x) => {
        const cur = x as CompContextFrame;
        const next = { ...(cur.part_styles[part] ?? {}), ...patch };
        for (const k of Object.keys(next) as (keyof PartStyle)[])
          if (next[k] === undefined) delete next[k];
        return { part_styles: { ...cur.part_styles, [part]: next } } as Partial<Frame>;
      },
      label,
      `part-${part}`,
    );
  const badge = part === 'number';
  const name = CONTEXT_PARTS.find((p) => p.id === part)!.label.toLowerCase();
  return (
    <div className="zctx-look" data-testid={`part-look-${part}`}>
      <ColourField
        label="Text colour"
        value={style.color}
        onChange={(c) => set({ color: c ?? undefined }, `Colour of ${name}`)}
      />
      <ColourField
        label="Background"
        value={style.bg}
        onChange={(c) => set({ bg: c ?? undefined }, `Background of ${name}`)}
      />
      <Slider
        label="Size"
        value={style.size ?? 1}
        min={0.5}
        max={2}
        step={0.05}
        formatValue={(v) => `${Math.round(v * 100)}%`}
        onValueChange={(v) => set({ size: v === 1 ? undefined : v }, `Size of ${name}`)}
      />
      <div className="zctx-look__row">
        <Switch
          label="Bold"
          checked={style.bold ?? false}
          onCheckedChange={(v) => set({ bold: v || undefined }, `Bold ${name}`)}
        />
        <Switch
          label="Italic"
          checked={style.italic ?? false}
          onCheckedChange={(v) => set({ italic: v || undefined }, `Italic ${name}`)}
        />
      </div>
      {badge ? (
        <>
          <Select
            label="Border"
            size="sm"
            value={style.border_style ?? 'solid'}
            onValueChange={(v) =>
              set({ border_style: v as PartStyle['border_style'] }, 'Number border')
            }
            options={BORDERS.map((b) => ({ value: b, label: b[0]!.toUpperCase() + b.slice(1) }))}
          />
          <Slider
            label="Border width"
            value={style.border_w ?? 0.06}
            min={0}
            max={0.3}
            step={0.01}
            formatValue={(v) => `${v.toFixed(2)} em`}
            onValueChange={(v) => set({ border_w: v }, 'Number border width')}
          />
          <Slider
            label="Corner radius"
            value={style.radius ?? 0.8}
            min={0}
            max={1.2}
            step={0.05}
            formatValue={(v) => `${v.toFixed(2)} em`}
            onValueChange={(v) => set({ radius: v }, 'Number corner radius')}
          />
          <Slider
            label="Padding"
            value={style.padding ?? 0.12}
            min={0}
            max={0.6}
            step={0.02}
            formatValue={(v) => `${v.toFixed(2)} em`}
            onValueChange={(v) => set({ padding: v }, 'Number padding')}
          />
          <ColourField
            label="Border colour"
            value={style.border_color}
            onChange={(c) => set({ border_color: c ?? undefined }, 'Number border colour')}
          />
          <Switch
            label="Shadow"
            checked={style.shadow ?? false}
            onCheckedChange={(v) => set({ shadow: v || undefined }, 'Number shadow')}
          />
        </>
      ) : null}
      <Button
        size="sm"
        variant="ghost"
        disabled={!Object.keys(style).length}
        onClick={() =>
          act.update(
            (x) => {
              const rest = { ...(x as CompContextFrame).part_styles };
              delete rest[part];
              return { part_styles: rest } as Partial<Frame>;
            },
            `Reset ${name}`,
            undefined,
            [f.id],
          )
        }
      >
        Reset this part
      </Button>
    </div>
  );
}

/**
 * Says plainly what the rows of a Context frame do now that "level with the composition" is on: they follow it on the
 * same page (wherever the frame stands) and on the facing page; on another spread, or in a turned frame, they flow.
 */
export function followNote(
  place: 'same' | 'facing' | 'other',
  linked: boolean,
  turned: boolean,
): { on: boolean; text: string } {
  if (!linked)
    return { on: false, text: 'Link this frame to a composition to level its rows with it.' };
  if (turned)
    return {
      on: false,
      text: 'This frame, or its composition, is turned, so the rows flow. Straighten it to level them.',
    };
  if (place === 'other')
    return {
      on: false,
      text: 'The composition is on another spread, so the rows flow here. Put this frame on the same page or the facing page to level them.',
    };
  return {
    on: true,
    text:
      place === 'same'
        ? 'The rows follow the composition on this page, wherever this frame stands.'
        : 'The rows follow the composition on the facing page.',
  };
}

function FollowHint({ f }: { f: CompContextFrame }) {
  const pages = useDoc((s) => s.pages);
  const comp = findComposition(pages, f.composition_id)?.frame;
  const note = followNote(
    linkedPlace(pages, f.id, f.composition_id ?? undefined),
    Boolean(comp),
    Boolean(f.rotation || comp?.rotation),
  );
  const drawn = useFits((s) => (comp ? s.info[comp.id]?.size : undefined)) ?? comp?.size;
  const capped = note.on && drawn !== undefined && f.size > drawn + 0.005;
  return (
    <p className="studio-hint" data-testid="context-follow-note" data-following={note.on}>
      {note.text}
      {capped
        ? ` Its text is drawn at the composition's size (${Math.round(drawn * 100) / 100}), not the larger size set here, so that every row can stand level.`
        : ''}
    </p>
  );
}

/** What the Context lists and how: view, grouping, alignment, and each part's look. */
function ContextLook({ f }: { f: CompContextFrame }) {
  const [part, setPart] = useState<ContextPart>('original');
  return (
    <BarPopover label="Context layout and look" local="ctxnum" testId="panel-context-look">
      <section className="studio-bar-pop__sec" aria-label="What the context lists">
        <h3 className="studio-bar-pop__h">What it lists</h3>
        <Segmented
          label="What the context lists"
          size="sm"
          value={f.view === 'sentences' ? 'replaced' : f.view}
          onValueChange={(v) =>
            act.update({ view: v as ContextView } as Partial<Frame>, 'Context view')
          }
          options={VIEW_OPTIONS.map((v) => ({ value: v.id, label: v.label }))}
        />
        {f.view !== 'passages' ? (
          <>
            <h3 className="studio-bar-pop__h">Group the words by</h3>
            <div data-testid="context-grouping">
              <Segmented
                label="Group the words by"
                size="sm"
                value={f.grouping}
                onValueChange={(v) =>
                  act.update(
                    { grouping: v as ContextGrouping } as Partial<Frame>,
                    'Context grouping',
                  )
                }
                options={CONTEXT_GROUPINGS.map((g) => ({ value: g.id, label: g.label }))}
              />
            </div>
            <p className="studio-hint">
              {CONTEXT_GROUPINGS.find((g) => g.id === f.grouping)?.hint}
            </p>
            <Switch
              label="Level with the composition"
              description="Each row sits level with its words, on this page or the facing one."
              checked={f.align}
              onCheckedChange={(v) =>
                act.update({ align: v } as Partial<Frame>, 'Align to composition')
              }
            />
            {f.align ? <FollowHint f={f} /> : null}
          </>
        ) : null}
      </section>
      <section className="studio-bar-pop__sec" aria-label="Part style">
        <h3 className="studio-bar-pop__h">Style of a part</h3>
        <Select
          label="Part"
          size="sm"
          value={part}
          onValueChange={(v) => setPart(v as ContextPart)}
          options={CONTEXT_PARTS.map((p) => ({ value: p.id, label: p.label }))}
        />
        <PartLook f={f} part={part} />
      </section>
    </BarPopover>
  );
}

/**
 * What a Context frame does not draw, for the Effects sheet: a frame that lists the replaced words wears the composition's
 * word style (one word a row: no spacing or indent), and one that lists passages draws them in the passage style.
 */
export function contextUnused(view: ContextView) {
  return view === 'passages'
    ? {
        marks: 'This frame lists source passages, so the changed-word style does not show in it.',
        weight:
          'Passages are drawn in the passage style, so the weight does not show in this frame.',
        flowText: 'Passages are drawn in the passage style, so this does not show in this frame.',
      }
    : {
        passages:
          'This frame lists the replaced words, so the source-passage style does not show in it. List the passages to use it.',
        flowText: 'Each row is one word, so this does not show in this frame.',
      };
}

/** The Effects button of a Context frame: Compose's effects for the composition are the base, the Context's edits sit on top. */
function ContextEffects({ f, compact }: { f: CompContextFrame; compact?: boolean }) {
  const pages = useDoc((s) => s.pages);
  const comp = findComposition(pages, f.composition_id)?.frame;
  const ver = useFrameVersion(comp?.variant_id ?? null, comp?.revision ?? null);
  const base = useMemo(() => (comp ? [comp.block.effects, comp.effects] : []), [comp]);
  return (
    <FrameEffects
      frame={f}
      variant={ver.variant}
      baseLayers={base}
      subject="its composition"
      compact={compact}
      unused={contextUnused(f.view)}
    />
  );
}

export function CompContextTools({ f, compact }: { f: CompContextFrame; compact?: boolean }) {
  const comps = useCompositions();
  const names = useVariantNames(comps.map((c) => c.frame.variant_id));
  const current = comps.find((c) => c.frame.id === f.composition_id);
  const options = comps.map((c) => ({ value: c.frame.id, label: compositionLabel(c, names) }));
  const linkedText = current ? compositionLabel(current, names) : 'Choose composition';
  return (
    <>
      <Popover
        label="Composition this one tells about"
        trigger={
          <Button
            size="sm"
            variant="secondary"
            data-no-select=""
            data-testid="context-link-button"
            title={current ? `Tells about ${linkedText}` : 'Choose the composition it tells about'}
            aria-label={current ? `Context of ${linkedText}` : 'Choose composition'}
          >
            {current ? `Of: ${linkedText}` : 'Choose composition…'}
          </Button>
        }
      >
        <div className="studio-pop studio-pop--frame zctx-pop" data-no-select="">
          <h3 className="zctx-pop__h">This frame tells about</h3>
          <Select
            label="Composition"
            size="sm"
            value={f.composition_id ?? ''}
            placeholder="Choose a composition"
            onValueChange={(v) => linkContext(f, v || null)}
            options={options}
          />
          {!comps.length ? (
            <p className="studio-hint">There is no composition in this zine yet. Add one first.</p>
          ) : (
            <p className="studio-hint">
              It starts in that composition’s text style and effects. Change them here to make this
              one different.
            </p>
          )}
        </div>
      </Popover>
      <ContextLook f={f} />
      <ContextEffects f={f} compact={compact} />
    </>
  );
}

/** Inspector line: what a composition or Context frame is linked to, and how to follow it. */
export function ContextLinkNote({ frame }: { frame: Frame }) {
  const pages = useDoc((s) => s.pages);
  const comps = useCompositions();
  const linked = frame.type === 'comp_context' ? frame.composition_id : null;
  const found = comps.find((c) => c.frame.id === linked);
  const names = useVariantNames([found?.frame.variant_id ?? null]);
  if (frame.type === 'comp_context') {
    const comp = found ? { f: found.frame, i: found.pageIndex } : undefined;
    return (
      <p className="studio-hint" data-testid="context-link-note">
        {comp
          ? `Tells what happened in ${compositionLabel(found!, names)}. Its numbers are that composition’s numbers.`
          : 'Not linked yet: choose the composition it describes.'}
        {comp ? (
          <>
            {' '}
            <button
              type="button"
              className="studio-link"
              onClick={() => useDoc.getState().select([comp.f.id], comp.i)}
            >
              Select the composition
            </button>
          </>
        ) : null}
      </p>
    );
  }
  if (frame.type === 'composition') {
    const ctx = contextsOf(pages, frame.id);
    if (!ctx.length) return null;
    return (
      <p className="studio-hint" data-testid="context-link-note">
        {ctx.length === 1 ? 'Has a Context frame' : `Has ${ctx.length} Context frames`} on page{' '}
        {[...new Set(ctx.map((c) => c.pageIndex + 1))].join(', ')}.{' '}
        <button
          type="button"
          className="studio-link"
          onClick={() => useDoc.getState().select([ctx[0]!.frame.id], ctx[0]!.pageIndex)}
        >
          Select the context
        </button>
      </p>
    );
  }
  return null;
}
