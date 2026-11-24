// What happened in a composition, drawn: the body of a Context frame (and of a composition frame switched to show its
// context). Two views: the replaced words, or the source passages with the tracked words lit. The replaced words are
// grouped by word, sentence or paragraph; by default only the replaced (original) words show, each wearing the effect
// of its new word in the composition, so the eye maps them without numbers or arrows. Number, struck original, arrow,
// new word, source and group label are switches, each part with a style of its own. Beside its composition, on the
// same page or the facing one, every row stands level with the words it tells about.
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { CSSProperties } from 'react';
import type { GroupMember } from '../../compose/deps';
import type { CompContextFrame, CompositionFrame, ContextView, Page, TextLike } from '../model';
import { sameSpread } from '../spread';
import { CONTEXT_PART_DEFAULTS, contextUnits, numbersShown, partFlags } from '../contextDisplay';
import type { ContextPart, ContextUnit, PartFlags, PartStyle } from '../contextDisplay';
import {
  FILL_STYLES,
  InkFilters,
  MarkedText,
  PassageText,
  markLeadingExtra,
} from '../compose-effects';
import type { EffectsConfig, MarkLike, PassageHighlight } from '../compose-effects';
import { contextFromVariant, layoutRows, passagesUsed } from '../compositionContext';
import type { ContextEntry, ContextDoc } from '../compositionContext';
import type { RenderEnv } from './env';
import { composeBlockSize, resolveVariantBlock, resolveVariantEffects } from './variantEffects';
import type { BlockFormat } from '../model';
import { RELAYOUT_EVENT, pageGeom, spanInPage, textOffsetBand } from './measure';
import { blockStyle } from './richtext';
import { colourOf } from './env';
import { useFrameVersion } from './version';
import { marginRoomEm, marginRoomFlow } from './marginRoom';
import { Missing, Placeholder, TextBox, useGroup } from './FrameView';
import { PagesContext, useLinkedComposition } from './linked';
import './context.css';

/** The composition's data as the Context needs it, and where each cited passage comes from. */
function useCompositionContext(comp: CompositionFrame) {
  const ver = useFrameVersion(comp.variant_id, comp.revision);
  const variant = ver.variant;
  const groupId = variant?.group_id ?? variant?.marks?.find((m) => m.group_id)?.group_id ?? null;
  const group = useGroup(groupId);
  const pageInfo =
    variant?.pages[Math.min(comp.page, Math.max(0, (variant?.pages.length ?? 1) - 1))];
  /** Where the composition's page starts in the variant's text: the doc's offsets are counted from here. */
  const base = pageInfo?.char_start ?? 0;
  const doc: ContextDoc | null = useMemo(() => {
    if (!variant) return null;
    return contextFromVariant(variant, pageInfo);
  }, [variant, pageInfo]);
  const members = useMemo(() => {
    const m = new Map<string, GroupMember>();
    for (const x of group.data?.members ?? []) m.set(x.chunk_id, x);
    return m;
  }, [group.data]);
  return { ver, variant, doc, members, base };
}

/**
 * The effects of the composition a Context frame tells about, as the frame draws them: the rows wear the composition's
 * Word style, so a reader can match a word here to the same-looking word there.
 */
export interface ContextEffects {
  effects: EffectsConfig;
  /** The block font size in px (the effects' px parameters are relative to it). */
  size: number;
  ground: string;
  flags: PartFlags;
  styles: Partial<Record<ContextPart, PartStyle>>;
  members: ReadonlyMap<string, GroupMember>;
  env: RenderEnv;
}
const ContextEffectsContext = createContext<ContextEffects | null>(null);

/** The display options of a Context frame (what its parts show and how they look). */
export type ContextDisplay = Pick<
  CompContextFrame,
  | 'grouping'
  | 'show_number'
  | 'show_original'
  | 'strike_original'
  | 'show_arrow'
  | 'show_replacement'
  | 'show_source'
  | 'show_label'
  | 'show_meta'
  | 'part_styles'
>;
/** What a composition frame switched to show its context uses: the defaults, labelled when it asks for sentences. */
export function compositionDisplay(view: ContextView): ContextDisplay {
  return { ...CONTEXT_PART_DEFAULTS, show_label: view === 'sentences' };
}

/** A part's own style as CSS, over what it inherits from the frame. The number badge uses the whole box. */
export function partCss(
  style: PartStyle | undefined,
  env: RenderEnv,
  badge = false,
): CSSProperties {
  const s = style ?? {};
  const css: CSSProperties = {};
  if (s.color) css.color = colourOf(env, s.color);
  if (s.bg) css.backgroundColor = colourOf(env, s.bg);
  if (s.size) css.fontSize = `${s.size}em`;
  if (s.bold !== undefined) css.fontWeight = s.bold ? 700 : 400;
  if (s.italic !== undefined) css.fontStyle = s.italic ? 'italic' : 'normal';
  if (badge) {
    const w = s.border_w ?? 0.06;
    const kind = s.border_style ?? 'solid';
    css.borderWidth = kind === 'none' ? 0 : `${w}em`;
    css.borderStyle = kind === 'none' ? 'none' : kind;
    const bc = s.border_color ?? s.color;
    css.borderColor = bc ? colourOf(env, bc) : 'currentColor';
    css.borderRadius = `${s.radius ?? 0.8}em`;
    css.padding = `${s.padding ?? 0.12}em ${(s.padding ?? 0.12) * 3 + 0.1}em`;
    if (s.shadow) css.boxShadow = '0.06em 0.08em 0.14em rgb(0 0 0 / 0.35)';
  }
  return css;
}

/** One word of a row, in the composition's mark effect (one mark over the whole word). */
function EffectWord({
  text,
  e,
  className,
  struck,
  style,
}: {
  text: string;
  e: ContextEntry;
  className: string;
  struck?: boolean;
  style?: CSSProperties;
}) {
  const fx = useContext(ContextEffectsContext);
  if (!fx)
    return (
      <b className={className} style={style}>
        {text}
      </b>
    );
  const mark: MarkLike = {
    start: 0,
    end: text.length,
    original: e.original,
    current: text,
    index: e.number - 1,
  };
  const kind = fx.effects.marks.style;
  return (
    <b
      className={`${className}${struck ? ' zc-struck' : ''}`}
      data-fx-style={kind}
      data-fx-shape={(FILL_STYLES as readonly string[]).includes(kind) || undefined}
      style={style}
    >
      <MarkedText
        text={text}
        marks={[mark]}
        effect={fx.effects.marks}
        textEffect={fx.effects.text}
        blockSize={fx.size}
        emBase={fx.size}
        context={{ ground: fx.ground, blend: 'multiply' }}
        titles={false}
        withFilters={false}
        bare
      />
    </b>
  );
}

function sourceLabel(e: ContextEntry, members: ReadonlyMap<string, GroupMember>): string {
  const m = e.passage ? members.get(e.passage.chunkId) : undefined;
  if (!m) return e.passage ? 'passage' : '';
  return [
    m.source_title,
    m.page_start !== null && m.page_start !== undefined ? `p. ${m.page_start}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** One replaced word: its parts in reading order, each one a switch. */
function Row({ e }: { e: ContextEntry }) {
  const fx = useContext(ContextEffectsContext)!;
  const { flags, styles } = fx;
  const src = flags.source ? sourceLabel(e, fx.members) : '';
  return (
    <li className="zc-row" data-ctx-n={e.number}>
      {flags.number ? (
        <span className="zc-n" style={partCss(styles.number, fx.env, true)}>
          {e.number}
        </span>
      ) : null}
      {flags.original ? (
        <EffectWord
          text={e.original}
          e={e}
          className="zc-was"
          struck={flags.strike}
          style={partCss(styles.original, fx.env)}
        />
      ) : null}
      {flags.arrow ? (
        <span className="zc-arrow" aria-label="replaced by" style={partCss(styles.arrow, fx.env)}>
          →
        </span>
      ) : null}
      {flags.replacement ? (
        <EffectWord
          text={e.replacement}
          e={e}
          className="zc-now"
          style={partCss(styles.replacement, fx.env)}
        />
      ) : null}
      {src ? (
        <span className="zc-src" style={partCss(styles.source, fx.env)}>
          {src}
        </span>
      ) : null}
    </li>
  );
}

function Empty({ what }: { what: string }) {
  return <p className="zc-empty">{what}</p>;
}

function UnitBody({ u }: { u: ContextUnit }) {
  const fx = useContext(ContextEffectsContext)!;
  return (
    <>
      {fx.flags.label && u.label ? (
        <span className="zc-label" style={partCss(fx.styles.label, fx.env)}>
          {u.label}
        </span>
      ) : null}
      <ol className="zc-list">
        {u.entries.map((e) => (
          <Row key={`${e.number}-${e.start}`} e={e} />
        ))}
      </ol>
    </>
  );
}

/** Rows level with the words they tell about: measured in the page (or the spread), kept up to date as either frame moves. */
function AlignedUnits({
  units,
  grouping,
  compId,
  base,
  unitMm,
  onLayout,
  onCap,
}: {
  units: ContextUnit[];
  grouping: string;
  compId: string;
  /** The page's mm per unit of frame size, to read the composition's drawn size. */
  unitMm: number;
  /** Told the size the composition is drawn at (frame size units), so this frame draws at it. */
  onCap: (size: number | null) => void;
  /** Where the composition's page starts in its text: the units' offsets are counted from there, the drawn lines from 0. */
  base: number;
  onLayout: (sig: string) => void;
}) {
  const boxRef = useRef<HTMLOListElement>(null);
  const [layout, setLayout] = useState<{ tops: number[]; bottom: number } | null>(null);
  const starts = units.map((u) => u.start);
  const key = starts.join(',');
  const findPoem = useCallback((): { comp: HTMLElement; poem: HTMLElement } | null => {
    // the composition is on this page, or on the page facing it: look outward until an ancestor holds it
    const sel = `[data-frame-id="${CSS.escape(compId)}"]`;
    for (let el = boxRef.current?.parentElement; el; el = el.parentElement) {
      const comp = el.querySelector<HTMLElement>(sel);
      const poem = comp?.querySelector<HTMLElement>('.zf-poem');
      if (comp && poem) return { comp, poem };
    }
    return null;
  }, [compId]);
  /** Where each row stands now, read from the page as drawn; null when it cannot be told (nothing to level with). */
  const compute = useCallback((): { tops: number[]; bottom: number } | null => {
    const box = boxRef.current;
    const pageEl = box?.closest<HTMLElement>('.zp');
    const found = findPoem();
    const poemPage = found?.poem.closest<HTMLElement>('.zp');
    if (!box || !pageEl || !found || !poemPage || !pageEl.offsetHeight || !poemPage.offsetHeight)
      return null;
    // Both are read against their own page (not against each other on screen), so the rows stay level wherever the two
    // pages stand: side by side, one above the other in a printout, or on different sheets; a page turned upside down on a
    // sheet is read from the other edge, so rows growing the box never move the measure.
    const hostPage = pageGeom(pageEl);
    const poemGeom = pageGeom(poemPage);
    const boxTop = spanInPage(box.getBoundingClientRect(), hostPage).top;
    const measured = starts.map((s) => {
      const band = textOffsetBand(found.poem, base + s);
      return band ? spanInPage(band, poemGeom).top - boxTop : null;
    });
    // nothing to level with at all: the rows flow. A sentence that starts where this frame draws no text (on another
    // page of the poem) follows the row before it instead of dropping every row's place.
    if (measured.every((t) => t === null)) return null;
    let prev = 0;
    const tops = measured.map((t) => (prev = t ?? prev));
    const rows = [...box.children] as HTMLElement[];
    // rows stand where their sentences are, one line pitch apart at the composition's size: no gap between them
    const gap = 0;
    return layoutRows(
      tops,
      rows.map((r) => r.offsetHeight),
      gap,
    );
  }, [findPoem, key, base]);
  const measure = useCallback(() => {
    const flow = findPoem()?.comp.querySelector<HTMLElement>('.zf-flow');
    const fs = flow ? parseFloat(flow.style.fontSize) : NaN;
    onCap(fs > 0 && unitMm > 0 ? Math.round((fs / unitMm) * 1000) / 1000 : null);
    const next = compute();
    if (!next) return setLayout(null);
    const round = (v: number[]) => v.map((x) => Math.round(x * 2) / 2);
    setLayout((cur) =>
      cur &&
      round(cur.tops).join() === round(next.tops).join() &&
      Math.round(cur.bottom) === Math.round(next.bottom)
        ? cur
        : { tops: next.tops, bottom: next.bottom },
    );
  }, [compute, findPoem, onCap, unitMm]);
  // The text fit tries sizes one after another and reads the frame's height at each. The rows settle a frame later
  // (measure above), so at each size the height would still be the last size's: this puts the rows where the size
  // asks for, at once, so the fit measures the layout the frame will draw at that size.
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const relayout = () => {
      const next = compute();
      if (!next) return;
      [...box.children].forEach((li, i) => {
        (li as HTMLElement).style.top = `${next.tops[i]}px`;
        (li as HTMLElement).style.position = 'absolute';
      });
      box.style.height = `${next.bottom}px`;
    };
    box.addEventListener(RELAYOUT_EVENT, relayout);
    return () => box.removeEventListener(RELAYOUT_EVENT, relayout);
  }, [compute]);
  // The poem this frame levels with is another element whenever its composition is drawn again (moved to another page,
  // its text refetched): the observers below must follow it, or they would watch a frame that is no longer on screen.
  const [poemEl, setPoemEl] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const now = findPoem()?.poem ?? null;
    if (now !== poemEl) setPoemEl(now);
    measure();
  });
  useLayoutEffect(() => {
    const box = boxRef.current;
    const found = findPoem();
    const hostEl = box?.closest<HTMLElement>('.zf');
    if (!box || !found || !hostEl) return;
    let raf = 0;
    const soon = () => {
      if (!raf)
        raf = requestAnimationFrame(() => {
          raf = 0;
          measure();
        });
    };
    const ro = new ResizeObserver(soon);
    const flow = found.comp.querySelector('.zf-flow');
    if (flow) ro.observe(flow);
    ro.observe(box);
    // gestures move frames by writing their style; a refit writes the flow's font size
    const mo = new MutationObserver(soon);
    for (const el of [found.comp, hostEl, flow, box.closest('.zf-flow')])
      if (el) mo.observe(el, { attributes: true, attributeFilter: ['style'] });
    void document.fonts?.ready.then(soon);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect();
      mo.disconnect();
    };
  }, [findPoem, measure, poemEl]);
  // the frame's text fit is measured again whenever the rows settle somewhere else (the fit cache keys on this)
  const sig = layout
    ? `${layout.tops.map((t) => Math.round(t)).join(',')}/${Math.round(layout.bottom)}`
    : 'flow';
  useLayoutEffect(() => onLayout(sig), [sig, onLayout]);
  return (
    <ol
      ref={boxRef}
      className="zc-aligned"
      aria-label="Replaced words, level with their sentences"
      data-ctx-grouping={grouping}
      data-ctx-layout={layout ? layout.tops.map((t) => Math.round(t)).join(',') : 'flow'}
      style={layout ? ({ height: `${layout.bottom}px` } as CSSProperties) : undefined}
    >
      {units.map((u, i) => (
        <li
          key={u.key}
          className="zc-sentence zc-sentence--placed"
          data-ctx-sentence={u.key}
          data-ctx-start={u.start}
          style={layout ? { top: `${layout.tops[i]}px` } : { position: 'relative' }}
        >
          <UnitBody u={u} />
        </li>
      ))}
    </ol>
  );
}

function ReplacedView({
  doc,
  grouping,
  align,
  compId,
  base,
  unitMm,
  onLayout,
  onCap,
}: {
  doc: ContextDoc;
  grouping: ContextDisplay['grouping'];
  align: boolean;
  compId: string;
  base: number;
  unitMm: number;
  onLayout: (sig: string) => void;
  onCap: (size: number | null) => void;
}) {
  const units = useMemo(() => contextUnits(doc, grouping), [doc, grouping]);
  if (!units.length) return <Empty what="No words were replaced in this composition." />;
  if (align)
    return (
      <AlignedUnits
        units={units}
        grouping={grouping}
        compId={compId}
        base={base}
        unitMm={unitMm}
        onLayout={onLayout}
        onCap={onCap}
      />
    );
  return (
    <ol className="zc-sentences" aria-label="Replaced words" data-ctx-grouping={grouping}>
      {units.map((u) => (
        <li key={u.key} className="zc-sentence" data-ctx-sentence={u.key} data-ctx-start={u.start}>
          <UnitBody u={u} />
        </li>
      ))}
    </ol>
  );
}

/**
 * The effects a Context frame draws with, resolved once: the composition's variant (its Compose format) is the base, then
 * the composition's own (its block's, then its frame's), then this frame's (unless the frame is the composition itself,
 * which is the same thing), the Riso inks resolved to colours, and the variant's mark and passage themes for the rest.
 */
export function resolveContextEffects(
  env: RenderEnv,
  host: TextLike,
  comp: CompositionFrame,
  variant: Parameters<typeof resolveVariantEffects>[1],
): EffectsConfig {
  const same = host.id === comp.id;
  return resolveVariantEffects(
    env,
    variant,
    same
      ? [host.block.effects, host.effects]
      : [comp.block.effects, comp.effects, host.block.effects, host.effects],
    'margin_index',
  );
}

/**
 * The text block a Context frame draws with: the composition's (its variant's font, size, leading, tracking, colour, then
 * the frame's own), then whatever the Context frame itself changed on top. A new Context starts in the style of its
 * composition; changing it afterwards is an override.
 */
export function resolveContextBlock(
  host: TextLike,
  comp: CompositionFrame,
  variant: Parameters<typeof resolveVariantBlock>[0],
): BlockFormat {
  if (host.id === comp.id) return resolveVariantBlock(variant, host.block);
  const own: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(host.block))
    if (k !== 'effects' && v !== undefined && v !== null) own[k] = v;
  return resolveVariantBlock(variant, { ...resolveVariantBlock(undefined, comp.block), ...own });
}

function PassagesView({
  doc,
  members,
  effects,
  env,
  showMeta,
  metaStyle,
  emBase,
}: {
  emBase: number;
  doc: ContextDoc;
  members: ReadonlyMap<string, GroupMember>;
  effects: EffectsConfig;
  env: RenderEnv;
  showMeta: boolean;
  metaStyle?: CSSProperties;
}) {
  const used = passagesUsed(doc);
  const ground = env.riso.enabled ? env.riso.paper : '#ffffff';
  if (!used.length)
    return <Empty what="No source passages: nothing was replaced from a passage." />;
  return (
    <div className="zc-passages">
      {used.map((u) => {
        const m = members.get(u.chunkId);
        if (!m) return null;
        const highlights: PassageHighlight[] = u.marks.map((k) => ({
          start: k.start,
          end: k.end,
          kind: 'source' as const,
          index: k.number - 1,
        }));
        return (
          <div
            key={u.chunkId}
            className="zf-passage zc-passage"
            data-ctx-n={u.marks.map((k) => k.number).join(' ')}
          >
            <PassageText
              text={m.text}
              highlights={highlights}
              effect={{ ...effects.passages, theme: 'margin_index' }}
              emBase={emBase}
              context={{ ground, blend: 'multiply' }}
            />
            {showMeta ? (
              <div className="zf-passage__meta" style={metaStyle}>
                {u.marks.map((k) => `${k.number} ${k.replacement}`).join(' · ')}
                {' — '}
                {[
                  m.source_title,
                  m.page_start !== null && m.page_start !== undefined ? `p. ${m.page_start}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

interface ShellProps {
  /** The frame that draws it: a Context frame, or a composition frame switched to show its context. */
  host: TextLike;
  comp: CompositionFrame;
  view: ContextView;
  align: boolean;
  /**
   * Where the composition is: on the "same" page as the host, on the "facing" page of its spread, or on some "other"
   * page (or the host IS the composition). Rows line up with the words on the same page when the frames stand side by
   * side, and across the two pages of a spread; on any other page they flow, in the studio and in print alike.
   */
  place?: 'same' | 'facing' | 'other';
  /** Older callers: the composition is on the same page. */
  samePage?: boolean;
  /** What the parts show; the defaults when a composition draws its own context. */
  display?: ContextDisplay;
  env: RenderEnv;
}

/**
 * What the frame's text fit depends on. It includes the resolved word style: the marks change the width and the height
 * of the rows, so a change of style must measure the fit (and the aligned rows) again.
 */
export function contextContentKey(k: {
  hostId: string;
  view: ContextView;
  beside: boolean;
  variantId: string;
  revision: number;
  page: number;
  marks: readonly { index: number; current: string }[];
  members: number;
  rowsSig: string;
  effects: EffectsConfig;
  /** The parts, grouping and part styles (see `displaySig`). */
  display?: string;
}): string {
  return `x|${k.hostId}|${k.view}|${k.beside}|${k.variantId}|${k.revision}|${k.page}|${k.marks
    .map((m) => `${m.index}${m.current}`)
    .join(
      ',',
    )}|${k.members}|${k.rowsSig}|${JSON.stringify(k.effects.marks)}|${JSON.stringify(k.effects.text)}|${JSON.stringify(k.effects.passages)}|${k.display ?? ''}`;
}

export function displaySig(d: ContextDisplay): string {
  return JSON.stringify([
    d.grouping,
    d.show_number,
    d.show_original,
    d.strike_original,
    d.show_arrow,
    d.show_replacement,
    d.show_source,
    d.show_label,
    d.show_meta,
    d.part_styles,
  ]);
}

export function ContextShell({
  host,
  comp,
  view,
  align,
  place,
  samePage,
  display: displayProp,
  env,
}: ShellProps) {
  const { ver, variant, doc, members, base } = useCompositionContext(comp);
  const [rowsSig, setRowsSig] = useState('');
  const [cap, setCap] = useState<number | null>(null);
  const display = useMemo(() => displayProp ?? compositionDisplay(view), [displayProp, view]);
  const where = place ?? (samePage === false ? 'facing' : 'same');
  const effects = useMemo(
    () => resolveContextEffects(env, host, comp, variant ?? undefined),
    [env, host, comp, variant],
  );
  // a new Context starts in its composition's text style; what the Context itself sets sits on top
  const block = useMemo(
    () => resolveContextBlock(host, comp, variant ?? undefined),
    [host, comp, variant],
  );
  const style = blockStyle(block, env);
  const ground = env.riso.enabled ? env.riso.paper : '#ffffff';
  const sig = displaySig(display);
  const flags = partFlags(display, numbersShown(effects.marks.style));
  const fxValue = useMemo<ContextEffects>(
    () => ({
      effects,
      size: composeBlockSize(variant ?? undefined),
      ground,
      flags,
      styles: display.part_styles,
      members,
      env,
    }),
    [effects, variant, ground, sig, members, env],
  );
  if (!comp.variant_id) return <Placeholder label="The composition has no text yet" env={env} />;
  if (ver.missing) return <Missing frame={host} ver={ver} env={env} />;
  if (!variant || !doc)
    return <Placeholder label={ver.failed ? 'Context unavailable' : 'Loading…'} env={env} />;
  const beside =
    host.id !== comp.id &&
    align &&
    view !== 'passages' &&
    !host.rotation &&
    !comp.rotation &&
    (where === 'facing' || where === 'same');
  // Rows level with the poem are drawn at the size the poem is drawn at (after its own fit), so that consecutive replaced
  // lines are one line pitch apart and every row can stand level; a smaller size of its own stays.
  const levelled: TextLike = !beside
    ? host
    : {
        ...host,
        valign: 'top',
        ...(cap !== null && cap < host.size
          ? { size: cap, max_size: Math.min(host.max_size ?? cap, cap) }
          : null),
      };
  const key = contextContentKey({
    hostId: host.id,
    view,
    beside,
    variantId: variant.id,
    revision: variant.revision,
    page: comp.page,
    marks: doc.marks,
    members: members.size,
    rowsSig,
    effects,
    display: `${displaySig(display)}|${flags.number}|${JSON.stringify(block)}|${beside ? cap : ''}`,
  });
  // ticks beside the replaced words need their strip too; the citation numbers are not drawn in a Context frame
  const room = marginRoomFlow(
    marginRoomEm(
      { ...effects.marks, citations: 'off' },
      fxValue.size,
      view !== 'passages' && doc.marks.length > 0,
    ),
  );
  return (
    <>
      <TextBox
        // rows level with the poem stand where the poem puts them, measured down from the top of their box: a bottom or
        // middle vertical alignment would move that box as the rows grow, and the rows would chase it for ever
        frame={levelled}
        env={env}
        contentKey={key}
        flowStyle={{
          ...style,
          ...room.style,
          lineHeight:
            Number(style.lineHeight ?? 1.35) + markLeadingExtra(effects.marks, fxValue.size),
        }}
        flowClass={`zf-contextof ${room.className}`.trim()}
      >
        {/* the ink bleed filters, wherever the frame is drawn (a page with no composition on it has none of its own) */}
        {view !== 'passages' && effects.marks.style === 'ink_bleed' ? <InkFilters /> : null}
        <ContextEffectsContext.Provider value={fxValue}>
          {view !== 'passages' ? (
            <ReplacedView
              doc={doc}
              grouping={display.grouping}
              align={beside}
              compId={comp.id}
              base={base}
              unitMm={env.pageW / 100}
              onLayout={setRowsSig}
              onCap={setCap}
            />
          ) : (
            <PassagesView
              doc={doc}
              members={members}
              effects={effects}
              env={env}
              showMeta={display.show_meta}
              metaStyle={partCss(display.part_styles.source, env)}
              emBase={fxValue.size}
            />
          )}
        </ContextEffectsContext.Provider>
      </TextBox>
    </>
  );
}

export function CompContextView({ frame, env }: { frame: CompContextFrame; env: RenderEnv }) {
  const linked = useLinkedComposition(frame.composition_id);
  const place = useLinkedPlace(frame.id, linked?.frame.id);
  if (!frame.composition_id) return <Placeholder label="Link this to a composition" env={env} />;
  if (!linked)
    return <Placeholder label="The composition is not on a page of this zine" env={env} />;
  return (
    <ContextShell
      host={frame}
      comp={linked.frame}
      view={frame.view}
      align={frame.align}
      place={place}
      display={frame}
      env={env}
    />
  );
}

/** Where the composition stands against the host: on its page, on the facing page of its spread, or elsewhere. */
export function linkedPlace(
  pages: readonly Page[] | null,
  hostId: string,
  compId: string | undefined,
): 'same' | 'facing' | 'other' {
  if (!pages || !compId) return 'other';
  const h = pages.findIndex((p) => p.frames.some((f) => f.id === hostId));
  const c = pages.findIndex((p) => p.frames.some((f) => f.id === compId));
  if (h < 0 || c < 0) return 'other';
  if (h === c) return 'same';
  return sameSpread(h, c, pages.length) ? 'facing' : 'other';
}

function useLinkedPlace(hostId: string, compId: string | undefined) {
  return linkedPlace(useContext(PagesContext), hostId, compId);
}
