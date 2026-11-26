// "Effects": how the words you changed, the passages they came from and the text around them look in a frame. The frame
// starts out wearing the effects set in Compose for its variant (the base layer, see render/variantEffects.ts); changing
// anything here is stored on the frame on top, and "Use Compose's effects" takes the frame back to the base.
//
// The panel is Compose's own effects editor (compose/ui/EffectsEditor), so a composition, a paragraph group and a
// Context frame all offer the same presets and the same controls as Compose does.
//
// Exports for other frame kinds (the Context frame mounts <FrameEffects> too):
//   <FrameEffects frame variant baseLayers? subject? />   the button + side sheet
//   useFrameEffects(frame, variant, baseLayers)           the state the sheet edits (config, block, origin, write, clear)
//   effectSamples(variant)                                the live preview text of the editor
import { useMemo, useState } from 'react';
import type { ComponentProps } from 'react';
import { Button, Sheet } from '../../../ui';
import { EffectsEditor } from '../../compose/ui/EffectsEditor';
import { allPresets, effectsPayload } from '../../compose/effects';
import type { EffectsConfig, MarkLike } from '../../compose/effects';
import type { EngineBlock } from '../../compose/api';
import type { Variant } from '../../compose/deps';
import type { CompositionFrame, ContextFrame, Frame, TextLike } from '../model';
import { isInk } from '../model';
import { useCatalogue } from '../api';
import { cssColour, remapEffects } from '../riso';
import { useDoc } from '../store';
import { useFrameVersion } from '../render/version';
import { effectsOrigin, resolveVariantBlock, resolveVariantConfig } from '../render/variantEffects';
import { ENGINE_DEFAULT_COLOUR } from '../matchCompose';
import { act } from './actions';
import { TBtn } from './ui';

type Raw = Record<string, unknown>;
const NO_LAYERS: unknown[] = [];

/** A frame's stored effects as plain CSS colours (a Riso zine stores inks; the controls speak hex). */
function flatten(value: unknown, paper: string, cat: ReturnType<typeof useCatalogue>): unknown {
  if (Array.isArray(value)) return value.map((v) => flatten(v, paper, cat));
  if (value && typeof value === 'object') {
    if (isInk(value)) return cssColour(value, { riso: true, paper, cat });
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, flatten(v, paper, cat)]));
  }
  return value;
}

const FALLBACK_TEXT = 'The cold silver lantern leans over the harbour.';
const PASSAGE_TEXT = 'The grey harbour keeps a patient lantern above the quiet water.';

/** What the live previews show: the variant's own paragraph and changed words, or a short invented line. */
export function effectSamples(variant: Variant | undefined): {
  sample: { text: string; marks: MarkLike[] };
  passageSample: { text: string; spans: { start: number; end: number }[] };
} {
  let sample: { text: string; marks: MarkLike[] } = {
    text: FALLBACK_TEXT,
    marks: [{ start: 9, end: 15, original: 'bitter', current: 'silver', index: 0 }],
  };
  const text = variant?.current_text ?? '';
  if (text.trim()) {
    const first = variant?.marks[0];
    const at = first ? first.start : 0;
    const from = text.lastIndexOf('\n', at - 1) + 1;
    let to = text.indexOf('\n', at);
    if (to < 0) to = text.length;
    const par = text.slice(from, to);
    if (par.trim()) {
      let marks: MarkLike[] = (variant?.marks ?? [])
        .filter((m) => m.start >= from && m.end <= to)
        .slice(0, 2)
        .map((m, i) => ({
          start: m.start - from,
          end: m.end - from,
          original: m.original,
          current: m.current,
          index: i,
        }));
      if (!marks.length) {
        const words = [...par.matchAll(/[\p{L}]{4,}/gu)];
        const w = words[1] ?? words[0];
        if (w?.index !== undefined)
          marks = [
            {
              start: w.index,
              end: w.index + w[0].length,
              original: 'before',
              current: w[0],
              index: 0,
            },
          ];
      }
      sample = { text: par, marks };
    }
  }
  const spans: { start: number; end: number }[] = [];
  for (const m of PASSAGE_TEXT.matchAll(/[\p{L}]{5,}/gu)) {
    if (spans.length < 2 && (m.index ?? 0) > 8)
      spans.push({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length });
  }
  return { sample, passageSample: { text: PASSAGE_TEXT, spans } };
}

/** The keys of a frame's own block that Compose also sets (the base layer's text look). */
const BLOCK_KEYS = ['font', 'leading', 'tracking', 'align', 'color'] as const;

export function useFrameEffects(
  f: TextLike,
  variant: Variant | undefined,
  baseLayers: unknown[] = NO_LAYERS,
) {
  const zine = useDoc((s) => s.zine)!;
  const cat = useCatalogue();
  const riso = zine.riso;
  const paper = riso.enabled ? riso.paper : '#ffffff';
  const own = f.block.effects as Raw | undefined;
  const config = useMemo(
    () =>
      resolveVariantConfig(variant, [
        ...baseLayers.map((l) => flatten(l, paper, cat)),
        flatten(own ?? {}, paper, cat),
        flatten(f.effects, paper, cat),
      ]),
    [variant, baseLayers, own, f.effects, paper, cat],
  );
  // the editor speaks CSS colours: a zine ink shows as the colour it prints in
  const block = useMemo(
    () => flatten(resolveVariantBlock(variant, f.block), paper, cat) as EngineBlock,
    [variant, f.block, paper, cat],
  );
  const origin = effectsOrigin(variant, [own, f.effects]);
  const write = (cfg: EffectsConfig, label: string) => {
    let payload = effectsPayload(cfg) as Raw;
    if (riso.enabled) payload = remapEffects(payload, riso.inks, riso.paper, cat);
    act.update(
      // The editor shows the merged effects (Compose, the block, then the frame's own `effects` on top), so what it writes is the
      // whole answer: the frame's own layer (Add context writes the citation style there) must not sit over it and win.
      (x) =>
        ({ block: { ...(x as TextLike).block, effects: payload }, effects: {} }) as Partial<Frame>,
      label,
    );
  };
  const writeBlock = (patch: Partial<EngineBlock>) => {
    // the frame sizes its own text (fit, the size field in the bar), so the editor's px size is never stored here
    const rest: Raw = { ...patch };
    delete rest.size;
    delete rest.effects;
    // The sheet's "reset text" sends every default (font, leading, tracking, align and the engine's colour): in a zine
    // that means "back to Compose's", so the keys go. The engine's default colour is never stored as a choice either.
    const reset = BLOCK_KEYS.filter((k) => k in rest).length >= 4;
    if (typeof rest.color === 'string' && rest.color.toLowerCase() === ENGINE_DEFAULT_COLOUR)
      delete rest.color;
    if (!Object.keys(rest).length && !reset) return;
    act.update((x) => {
      const block: Raw = { ...(x as TextLike).block };
      if (reset) for (const k of BLOCK_KEYS) delete block[k];
      else Object.assign(block, rest);
      return { block } as Partial<Frame>;
    }, 'Text effects');
  };
  const clear = () =>
    act.update((x) => {
      const rest: Raw = { ...(x as TextLike).block };
      delete rest.effects;
      for (const k of BLOCK_KEYS) delete rest[k];
      return { block: rest, effects: {} } as Partial<Frame>;
    }, "Use Compose's effects");
  const preset = allPresets().find((p) => p.id === config.preset);
  /** What the button says after "Effects:". */
  const name =
    origin === 'compose'
      ? preset
        ? `${preset.name} (Compose)`
        : 'From Compose'
      : origin === 'custom'
        ? (preset?.name ?? 'Custom')
        : (preset?.name ?? 'Standard');
  return { config, block, origin, name, write, writeBlock, clear, ground: paper, riso };
}

export interface FrameEffectsProps {
  frame: TextLike;
  /** The variant whose Compose format is the base layer (a Context frame passes its composition's). */
  variant: Variant | undefined;
  /** Effect layers under the frame's own (a Context frame passes its composition's). */
  baseLayers?: unknown[];
  /** Words for the origin line, for example "this composition" or "the linked composition". */
  subject?: string;
  /** Parts of the effects this frame does not draw, each with the reason (see the effects editor's `unused`). */
  unused?: ComponentProps<typeof EffectsEditor>['unused'];
  /** A crowded toolbar: the button drops its "Effects:" lead-in (the icon, the name and the tooltip still say it). */
  compact?: boolean;
}

export function FrameEffects({
  frame,
  variant,
  baseLayers,
  subject = 'this composition',
  compact = false,
  unused,
}: FrameEffectsProps) {
  const [open, setOpen] = useState(false);
  const fx = useFrameEffects(frame, variant, baseLayers);
  const { sample, passageSample } = useMemo(() => effectSamples(variant), [variant]);
  const context = useMemo(() => ({ ground: fx.ground, blend: 'multiply' as const }), [fx.ground]);
  const baseSet = effectsOrigin(variant, []) === 'compose';
  const note =
    fx.origin === 'compose'
      ? `These are the effects set in Compose for ${subject}. Change anything here and it is kept on this frame only.`
      : fx.origin === 'custom'
        ? baseSet
          ? `Changed in this zine, on top of the effects set in Compose for ${subject}.`
          : 'Set for this frame. Compose has no effects of its own for it.'
        : 'No effects were set in Compose for this one, so the standard look is used. Pick a preset or change anything below.';
  return (
    <>
      <TBtn
        label={`Effects: ${fx.name}`}
        tip="Word and passage effects: how changed words, their source passages and the text look in this frame"
        icon="highlight"
        text={compact ? fx.name : `Effects: ${fx.name}`}
        pressed={open}
        onClick={() => setOpen((v) => !v)}
        data-testid="word-style"
      />
      <Sheet
        open={open}
        onOpenChange={setOpen}
        title="Effects"
        description="How changed words, their source passages and the text around them look in this frame."
        modal={false}
        width={400}
        className="cmp-fx zfx-sheet"
      >
        <div className="zfx" data-no-select="" data-testid="frame-effects">
          <div className="zfx__origin" data-origin={fx.origin}>
            <p className="studio-hint" data-testid="word-style-note">
              {note}
              {fx.riso.enabled
                ? ' In a Riso zine, the colours print in the inks you chose for it.'
                : ''}
            </p>
            {fx.origin === 'custom' ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={fx.clear}
                data-testid="word-style-reset"
              >
                {baseSet ? "Use Compose's effects" : 'Reset effects'}
              </Button>
            ) : null}
          </div>
          <EffectsEditor
            config={fx.config}
            onChange={(cfg) => fx.write(cfg, 'Effects')}
            block={fx.block}
            onBlockChange={fx.writeBlock}
            context={context}
            sample={sample}
            passageSample={passageSample}
            hideSize
            unused={unused}
          />
        </div>
      </Sheet>
    </>
  );
}

/** The button for a composition or paragraph-group frame: its variant is the base layer. */
export function WordStyle({
  f,
  compact,
}: {
  f: CompositionFrame | ContextFrame;
  compact?: boolean;
}) {
  const ver = useFrameVersion(f.variant_id, f.revision);
  return (
    <FrameEffects
      frame={f}
      variant={ver.variant}
      compact={compact}
      subject={f.type === 'composition' ? 'this composition' : 'the linked composition'}
    />
  );
}
