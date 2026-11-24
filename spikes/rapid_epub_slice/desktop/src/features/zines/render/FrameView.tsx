// One frame of a page. Used by the canvas, thumbnails and the print route, so what you see is what prints.
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { unwrap, useApi } from '../../compose/deps';
import { useText } from '../../../api/queries/compose';
import type { Mark } from '../../compose/deps';
import type {
  CompositionFrame,
  ContextFrame,
  Frame,
  ImageFrame,
  ShapeFrame,
  TextFrame,
  TextLike,
} from '../model';
import { isInk, isTextLike } from '../model';
import { assetPath } from '../api';
import { useAsset } from '../assets';
import { fitCache, fitRange, fitSize } from '../fit';
import {
  CitationNotes,
  InkFilters,
  MarkedText,
  PassageText,
  markLeadingExtra,
  GHOST_ROOM,
  STANDING_LEADING_BUMP,
} from '../compose-effects';
import type { PassageHighlight } from '../compose-effects';
import { colourOf, defaultInk, useRenderEnv } from './env';
import type { RenderEnv } from './env';
import { cropPlacement, imageLayers } from './image';
import { DeltaText, blockStyle } from './richtext';
import { useFrameVersion } from './version';
import { relayoutFlow } from './measure';
import { composeBlockSize, useVariantEffects } from './variantEffects';
import { marginRoomEm, marginRoomFlow } from './marginRoom';
import { CompContextView, ContextShell, compositionDisplay } from './ContextBody';
import type { FrameVersion } from './version';

const STROKE_UNIT = 0.25; // stroke_w is in quarter-u (u = 1 % of the page width)

export function useFontsTick(): number {
  const [tick, setTick] = useState(() =>
    typeof document !== 'undefined' && document.fonts?.status === 'loaded' ? 1 : 0,
  );
  useEffect(() => {
    let live = true;
    void document.fonts?.ready.then(() => live && setTick((t) => t + 1));
    const onDone = () => live && setTick((t) => t + 1);
    document.fonts?.addEventListener?.('loadingdone', onDone);
    return () => {
      live = false;
      document.fonts?.removeEventListener?.('loadingdone', onDone);
    };
  }, []);
  return tick;
}

function frameStyle(f: Frame): CSSProperties {
  return {
    left: `${f.box.x * 100}%`,
    top: `${f.box.y * 100}%`,
    width: `${f.box.w * 100}%`,
    height: `${f.box.h * 100}%`,
    transform: f.rotation ? `rotate(${f.rotation}deg)` : undefined,
    opacity: f.opacity,
    zIndex: f.z,
  };
}

function chrome(f: TextLike | ImageFrame, env: RenderEnv): CSSProperties {
  const s: CSSProperties = {};
  const fill = 'fill' in f ? f.fill : null;
  if (fill) s.background = colourOf(env, fill);
  if (f.stroke && f.stroke_w > 0) {
    s.border = `calc(var(--u) * ${f.stroke_w * STROKE_UNIT}) solid ${colourOf(env, f.stroke)}`;
  }
  if (f.radius > 0) s.borderRadius = `${f.radius}%`;
  return s;
}

// ------------------------------------------------------------------------------------------------- text box + fit
interface TextBoxProps {
  frame: TextLike;
  env: RenderEnv;
  /** Changes whenever the rendered content changes (part of the fit cache key). */
  contentKey: string;
  children: ReactNode;
  flowClass?: string;
  flowStyle?: CSSProperties;
}

export function TextBox({ frame, env, contentKey, children, flowClass, flowStyle }: TextBoxProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const flowRef = useRef<HTMLDivElement>(null);
  const range = fitRange(frame);
  const auto = frame.fit === 'auto';
  const [size, setSize] = useState(auto ? range.max : frame.size);
  const [overflow, setOverflow] = useState(false);
  const fonts = useFontsTick();
  const uMm = env.pageW / 100;
  const wMm = frame.box.w * env.pageW;
  const hMm = frame.box.h * env.pageH;

  useLayoutEffect(() => {
    const box = boxRef.current;
    const flow = flowRef.current;
    if (!box || !flow) return;
    const apply = (s: number) => {
      flow.style.fontSize = `${s * uMm}mm`;
      relayoutFlow(flow);
    };
    const fitsAt = (s: number): boolean => {
      apply(s);
      if (frame.columns === 2) return flow.scrollWidth <= flow.clientWidth + 1;
      return flow.offsetHeight <= box.clientHeight + 0.5 && flow.scrollWidth <= box.clientWidth + 1;
    };
    const key = fitCache.key([
      contentKey,
      auto,
      auto ? range.min : frame.size,
      auto ? range.max : frame.size,
      wMm.toFixed(2),
      hMm.toFixed(2),
      frame.padding,
      frame.columns,
      env.pageW,
      // a thumbnail is drawn scaled down and lays its text out a little differently: it must not answer for the page
      env.mode,
      fonts,
    ]);
    let result = fitCache.get(key);
    if (!result) {
      result = auto ? fitSize(range, fitsAt) : { size: frame.size, overflow: !fitsAt(frame.size) };
      fitCache.set(key, result);
    }
    apply(result.size);
    setSize(result.size);
    setOverflow(result.overflow);
    env.onFit?.(frame.id, { size: result.size, overflow: result.overflow, auto });
  }, [
    contentKey,
    auto,
    range.min,
    range.max,
    frame.size,
    wMm,
    hMm,
    frame.padding,
    frame.columns,
    env.pageW,
    fonts,
    frame.id,
  ]);

  const justify =
    frame.valign === 'middle' ? 'center' : frame.valign === 'bottom' ? 'flex-end' : 'flex-start';
  return (
    <div
      className="zf-box"
      ref={boxRef}
      style={{
        padding: `calc(var(--u) * ${frame.padding})`,
        justifyContent: justify,
        overflow: frame.overflow ? 'visible' : 'hidden',
      }}
      data-fit-size={size.toFixed(2)}
      data-fit-overflow={overflow ? 'true' : 'false'}
      data-fit={frame.fit}
    >
      {overflow && env.mode === 'edit' ? (
        <span
          className="zf-overflow"
          title="This text does not fit the frame"
          data-testid="overflow-tab"
        >
          +
        </span>
      ) : null}
      <div
        ref={flowRef}
        className={flowClass ? `zf-flow ${flowClass}` : 'zf-flow'}
        style={{
          fontSize: `${size * uMm}mm`,
          columnCount: frame.columns === 2 ? 2 : undefined,
          columnGap: frame.columns === 2 ? 'calc(var(--u) * 2)' : undefined,
          columnFill: frame.columns === 2 ? 'auto' : undefined,
          height: frame.columns === 2 ? '100%' : undefined,
          ...flowStyle,
        }}
      >
        {children}
      </div>
    </div>
  );
}

function TextFrameView({ frame, env }: { frame: TextFrame; env: RenderEnv }) {
  const style = blockStyle(frame.block, env);
  const editing = env.mode === 'edit' && env.editingId === frame.id && env.renderEditor;
  const key = `t|${frame.delta.text}|${JSON.stringify(frame.delta.runs)}|${JSON.stringify(frame.block)}`;
  return (
    <TextBox frame={frame} env={env} contentKey={key} flowStyle={style}>
      {editing ? env.renderEditor!(frame, style) : <DeltaText delta={frame.delta} env={env} />}
    </TextBox>
  );
}

// ------------------------------------------------------------------------------------------ composition & context
export function useGroup(id: string | null) {
  const api = useApi();
  return useQuery({
    queryKey: ['zines', 'group', id],
    enabled: Boolean(id),
    queryFn: async ({ signal }) => unwrap(await api.getGroup(id!, { signal })).group,
    staleTime: 15_000,
  });
}

export function Placeholder({ label, env }: { label: string; env: RenderEnv }) {
  if (env.mode === 'print' || env.mode === 'view') return null;
  return <div className="zf-placeholder">{label}</div>;
}

/** The frame's pinned version cannot be read: say so, and (in the studio) offer the way out. */
export function Missing({ frame, ver, env }: { frame: Frame; ver: FrameVersion; env: RenderEnv }) {
  const update = env.mode === 'edit' && !ver.gone && ver.latest !== null && env.onUpdateRevision;
  const remove = env.mode === 'edit' && env.onRemoveFrame;
  const keep = (e: { stopPropagation: () => void }) => e.stopPropagation();
  return (
    <div className="zf-placeholder zf-missing" data-testid="version-missing">
      <span>
        {ver.gone ? 'This composition was deleted' : 'This version is no longer available'}
      </span>
      {update || remove ? (
        <span className="zf-missing__row">
          {update ? (
            <button
              type="button"
              className="zf-missing__btn"
              data-no-select=""
              onPointerDown={keep}
              onClick={(e) => {
                keep(e);
                env.onUpdateRevision!(frame.id, ver.latest!);
              }}
            >
              Use latest version
            </button>
          ) : null}
          {remove ? (
            <button
              type="button"
              className="zf-missing__btn"
              data-no-select=""
              onPointerDown={keep}
              onClick={(e) => {
                keep(e);
                env.onRemoveFrame!(frame.id);
              }}
            >
              Remove frame
            </button>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

function CompositionView({ frame, env }: { frame: CompositionFrame; env: RenderEnv }) {
  const ver = useFrameVersion(frame.variant_id, frame.revision);
  const variant = ver.variant;
  // Compose's own look is the base; the frame's studio edits sit on top (see variantEffects.ts).
  const { effects, block, runs } = useVariantEffects(env, variant, frame.block, frame.effects);
  const style = blockStyle(block, env);
  const composeSize = composeBlockSize(variant);
  // The source text is only fetched when a detail from it is switched on.
  const source = useText(
    frame.show_title || frame.show_author || frame.show_source ? variant?.text_id : undefined,
  ).data;
  if (frame.shows === 'context' && frame.variant_id)
    return (
      <ContextShell
        host={frame}
        comp={frame}
        view={frame.context_view}
        align={false}
        samePage
        display={{ ...compositionDisplay(frame.context_view), ...frame.context_display }}
        env={env}
      />
    );
  if (!frame.variant_id) return <Placeholder label="Choose a composition" env={env} />;
  if (ver.missing) return <Missing frame={frame} ver={ver} env={env} />;
  if (!variant)
    return <Placeholder label={ver.failed ? 'Composition unavailable' : 'Loading…'} env={env} />;
  const pageInfo = variant.pages[Math.min(frame.page, Math.max(0, variant.pages.length - 1))];
  const start = pageInfo?.char_start ?? 0;
  const end = pageInfo?.char_end ?? variant.current_text.length;
  const text = variant.current_text.slice(start, end);
  const marks: Mark[] = frame.show_marks
    ? variant.marks.filter((m) => m.start >= start && m.end <= end)
    : [];
  const ground = env.riso.enabled ? env.riso.paper : '#ffffff';
  // As in Compose: "struck through" needs more room above each line for the ghost word, and the Notes placement lists them
  const ghostRoom = effects.marks.style === 'strike_ghost' ? GHOST_ROOM : 0;
  const notes =
    effects.marks.citations === 'notes' &&
    (effects.marks.style === 'cite_sup' || effects.marks.style === 'cite_sub') &&
    marks.length > 0;
  const room = marginRoomFlow(marginRoomEm(effects.marks, composeSize, marks.length > 0));
  const key = `c|${variant.id}|${variant.revision}|${frame.page}|${frame.show_marks}|${frame.show_title}|${frame.show_author}|${frame.show_source}|${source?.title ?? ''}|${(source?.authors ?? []).join(',')}|${frame.replaced_words}|${JSON.stringify(effects.marks)}|${JSON.stringify(effects.text)}|${JSON.stringify(runs)}|${JSON.stringify(block)}`;
  return (
    <>
      <TextBox
        frame={frame}
        env={env}
        contentKey={key}
        flowStyle={{
          ...style,
          ...room.style,
          lineHeight:
            Number(style.lineHeight ?? 1.35) +
            STANDING_LEADING_BUMP +
            ghostRoom +
            markLeadingExtra(effects.marks, composeSize),
        }}
        flowClass={`zf-composition ${room.className}`.trim()}
      >
        {effects.marks.style === 'ink_bleed' ? <InkFilters /> : null}
        {frame.show_title ? (
          // the poem's own title; the variant's name (the studio's, "Variant 1") only until the text is known
          <div className="zf-title">{source?.title || variant.name}</div>
        ) : null}
        {frame.show_author && source?.authors.length ? (
          <div className="zf-byline" data-meta="author">
            {source.authors.join(', ')}
          </div>
        ) : null}
        {frame.show_source && source?.title ? (
          <div className="zf-byline" data-meta="source">
            {source.title}
          </div>
        ) : null}
        <div className="zf-poem">
          <MarkedText
            text={text}
            base={start}
            marks={marks}
            effect={effects.marks}
            textEffect={effects.text}
            blockSize={composeSize}
            emBase={composeSize}
            runs={runs}
            context={{ ground, blend: 'multiply' }}
            titles={false}
            withFilters={false}
            paragraphs
          />
        </div>
        {notes ? (
          <CitationNotes
            className="zf-notes"
            marks={marks.map((m) => ({
              start: m.start,
              end: m.end,
              original: m.original,
              current: m.current,
              index: m.index,
            }))}
          />
        ) : null}
        {frame.replaced_words && marks.length ? (
          <div className="zf-replaced">
            {marks.map((m) => (
              <span key={m.change_id}>
                <s>{m.original}</s> {m.current}
              </span>
            ))}
          </div>
        ) : null}
      </TextBox>
    </>
  );
}

function ContextView({ frame, env }: { frame: ContextFrame; env: RenderEnv }) {
  const g = useGroup(frame.group_id);
  const ver = useFrameVersion(frame.variant_id, frame.revision);
  const v = { data: ver.variant };
  const { effects, block } = useVariantEffects(
    env,
    v.data,
    frame.block,
    frame.effects,
    'hover_all',
  );
  const style = blockStyle(block, env);
  if (!frame.group_id) return <Placeholder label="Choose a paragraph group" env={env} />;
  if (ver.missing && frame.revision !== null) return <Missing frame={frame} ver={ver} env={env} />;
  const group = g.data;
  if (!group) return <Placeholder label={g.isError ? 'Group unavailable' : 'Loading…'} env={env} />;
  let members = (group.members ?? []).filter((m) => !m.excluded);
  if (frame.members !== 'all') {
    const want = new Set(frame.members);
    members = members.filter((m) => want.has(m.chunk_id));
  }
  if (frame.limit) members = members.slice(0, frame.limit);
  const marks = v.data?.marks ?? [];
  const ground = env.riso.enabled ? env.riso.paper : '#ffffff';
  const key = `x|${group.id}|${members.map((m) => m.chunk_id).join(',')}|${v.data?.revision ?? ''}|${frame.show_scores}|${frame.show_pages}|${frame.show_source}|${frame.show_credits}|${JSON.stringify(effects.passages)}`;
  return (
    <>
      <TextBox frame={frame} env={env} contentKey={key} flowStyle={style} flowClass="zf-context">
        {members.map((m) => {
          const highlights: PassageHighlight[] = marks
            .filter(
              (k) =>
                k.chunk_id === m.chunk_id &&
                k.chunk_char_start !== null &&
                k.chunk_char_end !== null,
            )
            .map((k) => ({
              start: k.chunk_char_start as number,
              end: k.chunk_char_end as number,
              kind: 'source' as const,
              index: k.index,
            }));
          return (
            <div key={m.chunk_id} className="zf-passage">
              <PassageText
                text={m.text}
                highlights={highlights}
                effect={effects.passages}
                emBase={composeBlockSize(v.data)}
                context={{ ground, blend: 'multiply' }}
              />
              <div className="zf-passage__meta">
                {[
                  frame.show_source ? m.source_title : null,
                  frame.show_pages && m.page_start !== null ? `p. ${m.page_start}` : null,
                  frame.show_scores ? m.score.toFixed(2) : null,
                  frame.show_credits && m.authors.length ? m.authors.join(', ') : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            </div>
          );
        })}
      </TextBox>
    </>
  );
}

// ------------------------------------------------------------------------------------------------- image & shape
export function useImageSource(
  f: ImageFrame,
  env: RenderEnv,
): { path: string | null; layerPaths: { ink: string; path: string }[] } {
  const id = f.asset_id;
  if (!id) return { path: null, layerPaths: [] };
  if (env.layer) {
    const layers = imageLayers(f.filter, env.riso.enabled ? env.riso.inks : [env.layer.ink]);
    const mine = layers.filter((l) => l.ink === env.layer!.ink);
    return {
      path: null,
      layerPaths: mine.map((l) => ({
        ink: l.ink,
        path: assetPath(id, {
          separate: l.ink,
          mode: env.layer!.halftone ? l.mode : l.mode === 'duotone' ? 'duotone' : 'mono',
          inks: l.inks,
          maxEdge: 1600,
        }),
      })),
    };
  }
  return {
    path: assetPath(id, {
      filter: f.filter,
      maxEdge: env.mode === 'thumb' ? 400 : env.mode === 'print' ? 3000 : 1600,
    }),
    layerPaths: [],
  };
}

function ImagePicture({
  f,
  env,
  path,
  tintInk,
}: {
  f: ImageFrame;
  env: RenderEnv;
  path: string;
  tintInk?: string;
}) {
  const asset = useAsset(path);
  const wMm = f.box.w * env.pageW;
  const hMm = f.box.h * env.pageH;
  if (!asset) return null;
  const style: CSSProperties = {};
  let box: CSSProperties;
  if (f.fit === 'crop' && f.crop) {
    const p = cropPlacement(f.crop, asset.width, asset.height, wMm, hMm);
    box = {
      position: 'absolute',
      left: `${p.left}%`,
      top: `${p.top}%`,
      width: `${p.width}%`,
      height: `${p.height}%`,
      maxWidth: 'none',
    };
  } else {
    box = {
      position: 'absolute',
      inset: 0,
      width: '100%',
      height: '100%',
      objectFit: f.fit === 'contain' ? 'contain' : 'cover',
      objectPosition: `${f.focal.x * 100}% ${f.focal.y * 100}%`,
    };
  }
  if (tintInk && env.layer?.kind === 'preview') style.filter = `url(#zr-ink-${tintInk})`;
  return (
    <img src={asset.url} alt="" className="zf-img" draggable={false} style={{ ...box, ...style }} />
  );
}

function ImageView({ frame, env }: { frame: ImageFrame; env: RenderEnv }) {
  const src = useImageSource(frame, env);
  if (!frame.asset_id) return <Placeholder label="Add a picture" env={env} />;
  return (
    <div className="zf-image" style={chrome(frame, env)} data-filter={frame.filter}>
      <div
        className="zf-image__clip"
        style={frame.radius > 0 ? { borderRadius: `${frame.radius}%` } : undefined}
      >
        {src.path ? <ImagePicture f={frame} env={env} path={src.path} /> : null}
        {src.layerPaths.map((l) => (
          <ImagePicture
            key={l.path}
            f={frame}
            env={env}
            path={l.path}
            tintInk={env.layer?.kind === 'preview' ? l.ink : undefined}
          />
        ))}
      </div>
    </div>
  );
}

function ShapeView({ frame, env }: { frame: ShapeFrame; env: RenderEnv }) {
  const stroke = frame.stroke ? colourOf(env, frame.stroke) : 'transparent';
  const sw = `calc(var(--u) * ${frame.stroke_w * STROKE_UNIT})`;
  if (frame.kind === 'line') {
    const horizontal = frame.box.w * env.pageW >= frame.box.h * env.pageH;
    return (
      <div
        className="zf-line"
        style={{
          background: stroke,
          ...(horizontal
            ? { left: 0, right: 0, top: '50%', height: sw, transform: 'translateY(-50%)' }
            : { top: 0, bottom: 0, left: '50%', width: sw, transform: 'translateX(-50%)' }),
        }}
      />
    );
  }
  return (
    <div
      className="zf-shape"
      style={{
        background: frame.fill ? colourOf(env, frame.fill) : 'transparent',
        border: frame.stroke && frame.stroke_w > 0 ? `${sw} solid ${stroke}` : undefined,
        borderRadius: frame.kind === 'ellipse' ? '50%' : undefined,
      }}
    />
  );
}

// ------------------------------------------------------------------------------------------------------ the frame
function FrameInner({ frame, env }: { frame: Frame; env: RenderEnv }) {
  switch (frame.type) {
    case 'text':
      return <TextFrameView frame={frame} env={env} />;
    case 'composition':
      return <CompositionView frame={frame} env={env} />;
    case 'context':
      return <ContextView frame={frame} env={env} />;
    case 'comp_context':
      return <CompContextView frame={frame} env={env} />;
    case 'image':
      return <ImageView frame={frame} env={env} />;
    case 'shape':
      return <ShapeView frame={frame} env={env} />;
  }
}

export const FrameView = memo(function FrameView({ frame }: { frame: Frame }) {
  const env = useRenderEnv();
  const textual = isTextLike(frame);
  const editing = env.mode === 'edit' && env.editingId === frame.id;
  const blank = frame.type === 'text' && !frame.delta.text.trim() && !editing;
  return (
    <div
      className={`zf zf--${frame.type}`}
      data-frame-id={frame.id}
      data-locked={frame.locked ? 'true' : undefined}
      data-type={frame.type}
      data-editing={editing ? 'true' : undefined}
      data-blank={blank && env.mode === 'edit' ? 'true' : undefined}
      style={{ ...frameStyle(frame), ...(textual ? chrome(frame, env) : {}) }}
    >
      <FrameInner frame={frame} env={env} />
    </div>
  );
});

export { defaultInk, isInk };
