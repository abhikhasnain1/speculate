import { useMemo, useState } from 'react';
import {
  Button,
  IconButton,
  Popover,
  Segmented,
  Select,
  Switch,
  SwatchPicker,
  cx,
} from '../../../ui';
import {
  BLEND_MODES,
  BORDER_STYLES,
  EFFECT_PALETTES,
  FX_RANGE,
  MARK_DEFAULTS,
  MARK_STYLES,
  MarkedText,
  PASSAGE_DEFAULTS,
  PASSAGE_STYLES,
  PassageText,
  TEXT_DEFAULTS,
  allPresets,
  applyPreset,
  deleteUserPreset,
  markReason,
  passageReason,
  saveUserPreset,
} from '../effects';
import type {
  BlendMode,
  BorderStyle,
  CitationPlacement,
  DrawEffect,
  EffectPreset,
  EffectsConfig,
  MarkEffect,
  MarkLike,
  MarkStyle,
  PassageEffect,
  PassageStyle,
  Reason,
  RenderContext,
} from '../effects';
import type { EngineBlock } from '../api';
import { FxField, FxSection } from './FxControls';
import '../compose.css';

/** The word highlight's own box, border and shadow, as one reset. */
const HIGHLIGHT_KEYS = [
  'intensity',
  'padX',
  'padY',
  'marginX',
  'marginY',
  'radius',
  'borderWidth',
  'borderStyle',
  'thickness',
  'offset',
  'shadow',
  'ghostOpacity',
] as const satisfies readonly (keyof MarkEffect)[];
/** Everything under "Experimental". */
const EXPERIMENTAL_KEYS = [
  'misX',
  'misY',
  'misAngle',
  'bleed',
  'grain',
  'roughness',
  'wobble',
  'skew',
  'jitter',
  'blend',
  'overprint',
] as const satisfies readonly (keyof MarkEffect)[];
const BLOCK_DEFAULTS: Required<
  Pick<EngineBlock, 'font' | 'size' | 'leading' | 'tracking' | 'align'>
> = {
  font: 'serif',
  size: 18,
  leading: 1.5,
  tracking: 0,
  align: 'left',
};
/** The passage highlight's own controls, as resets: the box, and the experimental range. */
const PASSAGE_BOX_KEYS = [
  'padX',
  'padY',
  'marginX',
  'marginY',
  'borderWidth',
  'borderStyle',
  'shadow',
] as const satisfies readonly (keyof PassageEffect)[];
const PASSAGE_EXPERIMENTAL_KEYS = EXPERIMENTAL_KEYS;

/** A short invented line each preset is shown on. */
const PRESET_SAMPLE: { text: string; marks: MarkLike[] } = {
  text: 'The lantern hums over the pale harbour.',
  marks: [
    { start: 4, end: 11, original: 'lamp', current: 'lantern', index: 0 },
    { start: 31, end: 38, original: 'quay', current: 'harbour', index: 1 },
  ],
};

/** What the editor needs: the effects, the block settings they sit beside, and a way to draw live samples. */
export interface EffectsEditorProps {
  config: EffectsConfig;
  onChange: (cfg: EffectsConfig) => void;
  /** The block's font, size, kerning (tracking), line spacing (leading) and alignment: the Text section edits these. */
  block: EngineBlock;
  onBlockChange: (patch: Partial<EngineBlock>) => void;
  context: RenderContext;
  /** The user's current paragraph, and changed words in it (synthesised from its own words when none exist yet). */
  sample: { text: string; marks: MarkLike[] };
  passageSample: { text: string; spans: { start: number; end: number }[] };
  /** Leave the font size out: a host that sizes its text elsewhere (the Zines studio fits and sizes a frame itself). */
  hideSize?: boolean;
  /**
   * Parts of the effects a host does not draw (a Context frame draws the changed words or the passages, one of the two):
   * each is a reason, and the controls it names are shown but off, with the reason beside them, so that every control
   * that is on changes what the frame shows. `marks`: the changed-word sections; `passages`: the Context tab;
   * `flowText`: word spacing, paragraph spacing and indent; `weight`: the weight.
   */
  unused?: { marks?: string; passages?: string; flowText?: string; weight?: string };
}

function Swatches({
  value,
  onPick,
  label,
}: {
  value: string;
  onPick: (hex: string) => void;
  label: string;
}) {
  return (
    <div className="cmp-fx__palettes" role="group" aria-label={label}>
      {EFFECT_PALETTES.map((p) => (
        <div key={p.id} className="cmp-fx__palette" role="group" aria-label={`${p.name} palette`}>
          <span className="cmp-fx__palname">{p.name}</span>
          <span className="cmp-fx__swatches">
            {p.colors.map((hex) => (
              <button
                key={hex}
                type="button"
                className={cx('cmp-fx__sw', value.toLowerCase() === hex && 'is-on')}
                style={{ background: hex }}
                aria-label={`${p.name} ${hex}`}
                aria-pressed={value.toLowerCase() === hex}
                onClick={() => onPick(hex)}
              />
            ))}
          </span>
        </div>
      ))}
      <Popover
        label="Custom colour"
        trigger={
          <Button size="sm" variant="ghost" icon="palette">
            Custom
          </Button>
        }
      >
        <SwatchPicker value={value} onChange={onPick} label="Custom colour" />
      </Popover>
    </div>
  );
}

type DrawKey = keyof DrawEffect;
interface DrawFieldsProps {
  e: DrawEffect;
  set: (patch: Partial<DrawEffect>) => void;
  /** Why a field does nothing for the chosen style, or null (the panel disables it and says so). */
  reason: (field: DrawKey) => Reason;
}

/** A switch that is off-limits for a reason: the reason replaces the description, so it is read, not only hovered. */
function ReasonSwitch({
  label,
  description,
  reason,
  checked,
  onCheckedChange,
}: {
  label: string;
  description: string;
  reason: Reason;
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
}) {
  return (
    <Switch
      label={label}
      description={reason ?? description}
      checked={checked}
      disabled={reason !== null}
      onCheckedChange={onCheckedChange}
    />
  );
}

/** The word's own box: padding, margin, border and shadow. Marks and passage highlights share it. */
function BoxFields({ e, set, reason }: DrawFieldsProps) {
  const R = FX_RANGE;
  return (
    <>
      <div className="cmp-fx__pair">
        <FxField
          label="Padding X"
          value={e.padX}
          min={R.padX[0]}
          max={R.padX[1]}
          step={0.01}
          unit="em"
          disabled={reason('padX') !== null}
          disabledHint={reason('padX') ?? undefined}
          onChange={(v) => set({ padX: v })}
        />
        <FxField
          label="Padding Y"
          value={e.padY}
          min={R.padY[0]}
          max={R.padY[1]}
          step={0.01}
          unit="em"
          disabled={reason('padY') !== null}
          disabledHint={reason('padY') ?? undefined}
          onChange={(v) => set({ padY: v })}
        />
        <FxField
          label="Margin X"
          value={e.marginX}
          min={R.marginX[0]}
          max={R.marginX[1]}
          step={0.01}
          unit="em"
          disabled={reason('marginX') !== null}
          disabledHint={reason('marginX') ?? undefined}
          onChange={(v) => set({ marginX: v })}
        />
        <FxField
          label="Margin Y"
          value={e.marginY}
          min={R.marginY[0]}
          max={R.marginY[1]}
          step={0.01}
          unit="em"
          disabled={reason('marginY') !== null}
          disabledHint={reason('marginY') ?? undefined}
          onChange={(v) => set({ marginY: v })}
        />
      </div>
      <div className="cmp-fx__pair">
        <FxField
          label="Border width"
          value={e.borderWidth}
          min={R.borderWidth[0]}
          max={R.borderWidth[1]}
          step={0.5}
          unit="px"
          disabled={reason('borderWidth') !== null}
          disabledHint={reason('borderWidth') ?? undefined}
          onChange={(v) => set({ borderWidth: v })}
        />
        <div className="cmp-fxf cmp-fxf--select">
          <span className="cmp-fxf__label" id="fx-border-style">
            Border style
          </span>
          <Select
            size="sm"
            label="Border style"
            value={e.borderStyle}
            onValueChange={(v) => set({ borderStyle: v as BorderStyle })}
            options={BORDER_STYLES.map((b) => ({ value: b, label: b }))}
          />
        </div>
      </div>
      <FxField
        label="Shadow"
        value={e.shadow}
        min={R.shadow[0]}
        max={R.shadow[1]}
        step={1}
        unit="px"
        disabled={reason('shadow') !== null}
        disabledHint={reason('shadow') ?? undefined}
        onChange={(v) => set({ shadow: v })}
      />
    </>
  );
}

/** Misregistration, bleed, grain, roughness, wobble, skew, jitter, blend and overprint. Marks and passage highlights share it. */
function ExperimentalFields({ e, set, reason }: DrawFieldsProps) {
  const R = FX_RANGE;
  const f = (k: DrawKey) => ({
    disabled: reason(k) !== null,
    disabledHint: reason(k) ?? undefined,
  });
  return (
    <>
      <div className="cmp-fx__pair">
        <FxField
          label="Misregistration X"
          value={e.misX}
          min={R.misX[0]}
          max={R.misX[1]}
          step={0.5}
          unit="px"
          {...f('misX')}
          onChange={(v) => set({ misX: v })}
        />
        <FxField
          label="Misregistration Y"
          value={e.misY}
          min={R.misY[0]}
          max={R.misY[1]}
          step={0.5}
          unit="px"
          {...f('misY')}
          onChange={(v) => set({ misY: v })}
        />
      </div>
      <FxField
        label="Misregistration angle"
        value={e.misAngle}
        min={R.misAngle[0]}
        max={R.misAngle[1]}
        step={0.5}
        unit="°"
        {...f('misAngle')}
        onChange={(v) => set({ misAngle: v })}
      />
      <FxField
        label="Ink bleed"
        value={e.bleed}
        min={R.bleed[0]}
        max={R.bleed[1]}
        step={0.05}
        scale={100}
        unit="%"
        {...f('bleed')}
        onChange={(v) => set({ bleed: v })}
      />
      <FxField
        label="Grain"
        value={e.grain}
        min={R.grain[0]}
        max={R.grain[1]}
        step={0.05}
        scale={100}
        unit="%"
        {...f('grain')}
        onChange={(v) => set({ grain: v })}
      />
      <FxField
        label="Roughness"
        value={e.roughness}
        min={R.roughness[0]}
        max={R.roughness[1]}
        step={0.05}
        scale={100}
        unit="%"
        {...f('roughness')}
        onChange={(v) => set({ roughness: v })}
      />
      <div className="cmp-fx__pair">
        <FxField
          label="Wobble"
          value={e.wobble}
          min={R.wobble[0]}
          max={R.wobble[1]}
          step={0.25}
          unit="px"
          {...f('wobble')}
          onChange={(v) => set({ wobble: v })}
        />
        <FxField
          label="Rotation jitter"
          value={e.jitter}
          min={R.jitter[0]}
          max={R.jitter[1]}
          step={0.25}
          unit="°"
          {...f('jitter')}
          onChange={(v) => set({ jitter: v })}
        />
      </div>
      <FxField
        label="Skew"
        value={e.skew}
        min={R.skew[0]}
        max={R.skew[1]}
        step={0.5}
        unit="°"
        {...f('skew')}
        onChange={(v) => set({ skew: v })}
      />
      <div className="cmp-fxf cmp-fxf--select">
        <span className="cmp-fxf__label">Blend mode</span>
        <Select
          size="sm"
          label="Blend mode"
          value={e.blend}
          disabled={reason('blend') !== null}
          onValueChange={(v) => set({ blend: v as BlendMode })}
          options={BLEND_MODES.map((b) => ({ value: b, label: b }))}
        />
      </div>
      <ReasonSwitch
        label="Overprint"
        description="Print the ink over the word, so the text shows through it. Needs a filled highlight."
        reason={reason('overprint')}
        checked={e.overprint}
        onCheckedChange={(v) => set({ overprint: v })}
      />
    </>
  );
}

const TIDY_NOTE =
  'Surrounding text reflows and line height grows so highlights, numbers and shadows never overlap. Turn it off to let effects overlap on purpose.';

/** The Composition / Context switch. Plain tabs: the arrow keys move between them. */
function FxTabs({
  value,
  onChange,
}: {
  value: 'composition' | 'context';
  onChange: (v: 'composition' | 'context') => void;
}) {
  const tabs = [
    { id: 'composition', label: 'Composition', hint: 'The changed words' },
    { id: 'context', label: 'Context', hint: 'The source passages' },
  ] as const;
  return (
    <div className="cmp-fxtabs" role="tablist" aria-label="What the effects style">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          id={`fx-tab-${t.id}`}
          aria-selected={value === t.id}
          aria-controls="fx-tabpanel"
          tabIndex={value === t.id ? 0 : -1}
          data-tab={t.id}
          className={cx('cmp-fxtabs__tab', value === t.id && 'is-on')}
          onClick={() => onChange(t.id)}
          onKeyDown={(ev) => {
            if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft') return;
            ev.preventDefault();
            const next = value === 'composition' ? 'context' : 'composition';
            onChange(next);
            document.getElementById(`fx-tab-${next}`)?.focus();
          }}
        >
          <span className="cmp-fxtabs__name">{t.label}</span>
          <span className="cmp-fxtabs__hint">{t.hint}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * The whole effects editor (presets above two tabs: Composition, the changed words; Context, the source passages) without a
 * container. Compose mounts it in its Effects sheet and the Zines studio mounts it for composition, paragraph group and
 * Context frames, so every place offers the same controls and presets.
 */
export function EffectsEditor({
  config,
  onChange,
  block,
  onBlockChange,
  context,
  sample,
  passageSample,
  hideSize = false,
  unused,
}: EffectsEditorProps) {
  const [presets, setPresets] = useState<EffectPreset[]>(() => allPresets());
  const [name, setName] = useState('');
  const m = config.marks;
  const p = config.passages;
  const info = MARK_STYLES.find((s) => s.id === m.style);
  const pinfo = PASSAGE_STYLES.find((s) => s.id === p.theme);

  const setMarks = (patch: Partial<EffectsConfig['marks']>) =>
    onChange({ ...config, preset: null, marks: { ...m, ...patch } });
  const setPassages = (patch: Partial<EffectsConfig['passages']>) =>
    onChange({ ...config, preset: null, passages: { ...p, ...patch } });
  const pickTheme = (id: PassageStyle) =>
    onChange({ ...config, preset: null, passages: { ...PASSAGE_DEFAULTS, ...p, theme: id } });

  const markRows = useMemo(() => MARK_STYLES, []);
  const t = config.text;
  const setText = (patch: Partial<EffectsConfig['text']>) =>
    onChange({ ...config, preset: null, text: { ...t, ...patch } });
  const resetMarks = (keys: readonly (keyof MarkEffect)[]) => {
    const d = MARK_DEFAULTS[m.style];
    const patch: Record<string, unknown> = {};
    for (const k of keys) patch[k] = d[k];
    setMarks(patch as Partial<EffectsConfig['marks']>);
  };
  const mReason = (f: keyof MarkEffect): Reason => markReason(m.style, f);
  const pReason = (f: keyof PassageEffect): Reason => passageReason(p.theme, f);
  const [tab, setTab] = useState<'composition' | 'context'>('composition');
  const resetPassages = (keys: readonly (keyof PassageEffect)[]) => {
    const patch: Record<string, unknown> = {};
    for (const k of keys) patch[k] = PASSAGE_DEFAULTS[k];
    setPassages(patch as Partial<EffectsConfig['passages']>);
  };
  const R = FX_RANGE;

  const pickStyle = (id: MarkStyle) => {
    const d = MARK_DEFAULTS[id];
    const keep: Partial<MarkEffect> = {};
    for (const k of EXPERIMENTAL_KEYS) (keep as Record<string, unknown>)[k] = m[k];
    // riso and ink bleed have a look of their own when the experimental values are still at "none"
    if (id === 'riso_overprint' && !m.misX && !m.misY)
      Object.assign(keep, { misX: d.misX, misY: d.misY });
    if (id === 'ink_bleed' && !m.bleed) keep.bleed = d.bleed;
    if (id !== 'ink_bleed' && id !== 'riso_overprint' && m.style === 'ink_bleed') keep.bleed = 0;
    if (id !== 'riso_overprint' && m.style === 'riso_overprint')
      Object.assign(keep, { misX: 0, misY: 0 });
    onChange({ ...config, preset: null, marks: { ...d, ...keep, tidy: m.tidy, color: m.color } });
  };
  /** The style's own preview: this style's box and look, with the experimental settings currently chosen. */
  const cardEffect = (id: MarkStyle): MarkEffect => {
    const d = MARK_DEFAULTS[id];
    const e: MarkEffect = {
      ...m,
      style: id,
      padX: d.padX,
      padY: d.padY,
      marginX: d.marginX,
      marginY: d.marginY,
    };
    if (id === 'riso_overprint' && m.style !== id) Object.assign(e, { misX: d.misX, misY: d.misY });
    if (id === 'ink_bleed' && m.style !== id) e.bleed = d.bleed;
    if (id !== 'ink_bleed' && id !== 'riso_overprint' && m.style === 'ink_bleed') e.bleed = 0;
    if (id !== 'riso_overprint' && m.style === 'riso_overprint')
      Object.assign(e, { misX: 0, misY: 0 });
    return e;
  };

  return (
    <div className="cmp-fx__body">
      <section aria-labelledby="fx-presets" className="cmp-fx__presetbox">
        <h3 id="fx-presets" className="cmp-fx__h">
          Presets
        </h3>
        <div className="cmp-fx__presets" role="group" aria-label="Presets">
          {presets.map((pr) => {
            const cfg = applyPreset(pr);
            return (
              <span key={pr.id} className="cmp-fx__preset">
                <button
                  type="button"
                  className={cx('cmp-fx__chip', config.preset === pr.id && 'is-on')}
                  aria-pressed={config.preset === pr.id}
                  data-preset={pr.id}
                  title={pr.description}
                  onClick={() => onChange(applyPreset(pr))}
                >
                  <span className="cmp-fx__chipname">{pr.name}</span>
                  <span className="cmp-fx__chipsample fx-scope" aria-hidden="true">
                    <MarkedText
                      text={PRESET_SAMPLE.text}
                      marks={PRESET_SAMPLE.marks}
                      effect={{ ...cfg.marks, citations: 'notes' }}
                      textEffect={cfg.text}
                      context={context}
                      titles={false}
                      className="cmp-fx__sample"
                    />
                  </span>
                </button>
                {!pr.builtin ? (
                  <IconButton
                    icon="close"
                    size="sm"
                    label={`Delete preset ${pr.name}`}
                    onClick={() => {
                      deleteUserPreset(pr.id);
                      setPresets(allPresets());
                    }}
                  />
                ) : null}
              </span>
            );
          })}
        </div>
        <form
          className="cmp-fx__save"
          onSubmit={(e) => {
            e.preventDefault();
            const saved = saveUserPreset(name, config);
            setPresets(allPresets());
            setName('');
            onChange({ ...config, preset: saved.id });
          }}
        >
          <input
            className="cmp-fx__input"
            aria-label="Preset name"
            placeholder="Save these settings as…"
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
          />
          <Button
            size="sm"
            type="submit"
            disabledReason={name.trim() ? undefined : 'Name the preset first'}
          >
            Save preset
          </Button>
        </form>
      </section>

      <FxTabs value={tab} onChange={setTab} />

      <div
        className="cmp-fx__tabpanel"
        role="tabpanel"
        id="fx-tabpanel"
        aria-labelledby={`fx-tab-${tab}`}
        data-tab={tab}
      >
        {tab === 'composition' ? (
          <>
            <FxSection
              id="highlight"
              inert={unused?.marks}
              title="Word highlight"
              summary={info?.label}
              defaultOpen
              onReset={() => resetMarks(HIGHLIGHT_KEYS)}
            >
              <div className="cmp-fx__styles" role="radiogroup" aria-label="Change mark style">
                {markRows.map((s) => {
                  const on = m.style === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      className={cx('cmp-fx__style', on && 'is-on')}
                      onClick={() => pickStyle(s.id)}
                      data-style={s.id}
                    >
                      <span className="cmp-fx__stylename">{s.label}</span>
                      <span className="cmp-fx__preview fx-scope" aria-hidden="true">
                        <MarkedText
                          text={sample.text}
                          marks={sample.marks}
                          effect={cardEffect(s.id)}
                          textEffect={t}
                          context={context}
                          titles={false}
                          className="cmp-fx__sample"
                        />
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="cmp-card__note">{info?.hint}</p>
              <h4 className="cmp-fx__sub">Colour</h4>
              <Swatches
                value={m.color}
                onPick={(hex) => setMarks({ color: hex })}
                label="Mark colour"
              />
              <FxField
                label="Opacity"
                value={m.intensity}
                min={R.intensity[0]}
                max={R.intensity[1]}
                step={0.05}
                scale={100}
                unit="%"
                disabled={mReason('intensity') !== null}
                disabledHint={mReason('intensity') ?? undefined}
                onChange={(v) => setMarks({ intensity: v })}
              />
              <FxField
                label="Corner radius"
                value={m.radius}
                min={R.radius[0]}
                max={R.radius[1]}
                step={1}
                unit="px"
                disabled={mReason('radius') !== null}
                disabledHint={mReason('radius') ?? undefined}
                onChange={(v) => setMarks({ radius: v })}
              />
              <div className="cmp-fx__pair">
                <FxField
                  label="Underline thickness"
                  value={m.thickness}
                  min={R.thickness[0]}
                  max={R.thickness[1]}
                  step={0.5}
                  unit="px"
                  disabled={mReason('thickness') !== null}
                  disabledHint={mReason('thickness') ?? undefined}
                  onChange={(v) => setMarks({ thickness: v })}
                />
                <FxField
                  label="Underline offset"
                  value={m.offset}
                  min={R.offset[0]}
                  max={R.offset[1]}
                  step={0.5}
                  unit="px"
                  disabled={mReason('offset') !== null}
                  disabledHint={mReason('offset') ?? undefined}
                  onChange={(v) => setMarks({ offset: v })}
                />
              </div>
              <FxField
                label="Ghost opacity"
                value={m.ghostOpacity}
                min={R.ghostOpacity[0]}
                max={R.ghostOpacity[1]}
                step={0.05}
                scale={100}
                unit="%"
                disabled={mReason('ghostOpacity') !== null}
                disabledHint={mReason('ghostOpacity') ?? undefined}
                onChange={(v) => setMarks({ ghostOpacity: v })}
              />
              <div title={mReason('citations') ?? undefined} data-field="Citations">
                <Segmented<CitationPlacement>
                  label="Citations"
                  size="sm"
                  value={m.citations}
                  disabled={mReason('citations') !== null}
                  onValueChange={(v) => setMarks({ citations: v })}
                  options={[
                    { value: 'margin', label: 'Margin' },
                    { value: 'notes', label: 'Notes' },
                    { value: 'off', label: 'Off' },
                  ]}
                />
              </div>
              <h4 className="cmp-fx__sub">Box, border and shadow</h4>
              <BoxFields e={m} set={setMarks} reason={mReason} />
            </FxSection>

            <FxSection
              id="text"
              title="Text"
              summary={hideSize ? (block.font ?? 'serif') : `${block.size ?? 18} px`}
              onReset={() => {
                onBlockChange(BLOCK_DEFAULTS);
                setText(TEXT_DEFAULTS);
              }}
            >
              <div className="cmp-fxf cmp-fxf--select">
                <span className="cmp-fxf__label">Font family</span>
                <Select
                  size="sm"
                  label="Font family"
                  value={block.font ?? 'serif'}
                  onValueChange={(v) =>
                    onBlockChange({ font: v as NonNullable<EngineBlock['font']> })
                  }
                  options={[
                    { value: 'serif', label: 'Serif' },
                    { value: 'sans', label: 'Sans' },
                    { value: 'display', label: 'Display' },
                    { value: 'mono', label: 'Mono' },
                  ]}
                />
              </div>
              {hideSize ? null : (
                <FxField
                  label="Size"
                  value={block.size ?? 18}
                  min={8}
                  max={72}
                  step={1}
                  unit="px"
                  onChange={(v) => onBlockChange({ size: v })}
                />
              )}
              <FxField
                label="Weight"
                disabled={Boolean(unused?.weight)}
                disabledHint={unused?.weight}
                value={t.weight}
                min={R.weight[0]}
                max={R.weight[1]}
                step={100}
                special={(v) => (v === 0 ? 'Auto' : undefined)}
                onChange={(v) => setText({ weight: v })}
              />
              <FxField
                label="Kerning"
                value={block.tracking ?? 0}
                min={-0.1}
                max={0.5}
                step={0.005}
                unit="em"
                onChange={(v) => onBlockChange({ tracking: Math.round(v * 1000) / 1000 })}
              />
              <FxField
                label="Word spacing"
                disabled={Boolean(unused?.flowText)}
                disabledHint={unused?.flowText}
                value={t.wordSpacing}
                min={R.wordSpacing[0]}
                max={R.wordSpacing[1]}
                step={0.01}
                unit="em"
                onChange={(v) => setText({ wordSpacing: v })}
              />
              <FxField
                label="Line spacing"
                value={block.leading ?? 1.5}
                min={0.9}
                max={3}
                step={0.05}
                onChange={(v) => onBlockChange({ leading: Math.round(v * 100) / 100 })}
              />
              <FxField
                label="Paragraph spacing"
                disabled={Boolean(unused?.flowText)}
                disabledHint={unused?.flowText}
                value={t.paragraphSpacing}
                min={R.paragraphSpacing[0]}
                max={R.paragraphSpacing[1]}
                step={0.05}
                unit="em"
                onChange={(v) => setText({ paragraphSpacing: v })}
              />
              <FxField
                label="First-line indent"
                disabled={Boolean(unused?.flowText)}
                disabledHint={unused?.flowText}
                value={t.indent}
                min={R.indent[0]}
                max={R.indent[1]}
                step={0.25}
                unit="em"
                onChange={(v) => setText({ indent: v })}
              />
              <Segmented<NonNullable<EngineBlock['align']>>
                label="Alignment"
                size="sm"
                value={block.align ?? 'left'}
                onValueChange={(v) => onBlockChange({ align: v })}
                options={[
                  { value: 'left', label: 'Left' },
                  { value: 'center', label: 'Centre' },
                  { value: 'right', label: 'Right' },
                  { value: 'justify', label: 'Justify' },
                ]}
              />
            </FxSection>

            <FxSection
              id="experimental"
              inert={unused?.marks}
              title="Experimental"
              summary="Break the rules"
              onReset={() => resetMarks(EXPERIMENTAL_KEYS)}
            >
              <p className="cmp-card__note">
                Misregistration, bleed and the rest are aesthetic accidents on purpose.
                Misregistration shifts the ink layer of a fill, or prints an off-register echo of an
                underlined word.
              </p>
              <ExperimentalFields e={m} set={setMarks} reason={mReason} />
            </FxSection>

            <FxSection
              id="layout"
              inert={unused?.marks}
              title="Layout behaviour"
              summary={m.tidy ? 'Keep text tidy' : 'Overlaps allowed'}
              onReset={() => setMarks({ tidy: true })}
            >
              <Switch
                label="Keep text tidy"
                description={TIDY_NOTE}
                checked={m.tidy}
                onCheckedChange={(v) => setMarks({ tidy: v })}
              />
            </FxSection>
          </>
        ) : (
          <>
            <FxSection
              id="passages"
              inert={unused?.passages}
              title="Source passages"
              summary={pinfo?.label}
              defaultOpen
              onReset={() => {
                setPassages({ ...PASSAGE_DEFAULTS, theme: p.theme, color: p.color });
              }}
            >
              <div className="cmp-fx__styles" role="radiogroup" aria-label="Passage theme">
                {PASSAGE_STYLES.map((s) => {
                  const on = p.theme === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      className={cx('cmp-fx__style', on && 'is-on')}
                      onClick={() => pickTheme(s.id)}
                      data-style={s.id}
                    >
                      <span className="cmp-fx__stylename">{s.label}</span>
                      <span className="cmp-fx__preview" aria-hidden="true">
                        <PassageText
                          text={passageSample.text}
                          effect={{ ...p, theme: s.id }}
                          context={context}
                          highlights={passageSample.spans.map((sp, i) => ({
                            ...sp,
                            kind:
                              s.id === 'trail'
                                ? 'trail'
                                : s.id === 'hover_all'
                                  ? i === 0
                                    ? 'hover'
                                    : 'source'
                                  : 'source',
                            index: i,
                            age: i,
                          }))}
                          className="cmp-fx__sample"
                        />
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="cmp-card__note">{pinfo?.hint}</p>
              <h4 className="cmp-fx__sub">Colour</h4>
              <Swatches
                value={p.color}
                onPick={(hex) => setPassages({ color: hex })}
                label="Passage colour"
              />
              <FxField
                label="Opacity"
                value={p.intensity}
                min={R.intensity[0]}
                max={R.intensity[1]}
                step={0.05}
                scale={100}
                unit="%"
                onChange={(v) => setPassages({ intensity: v })}
              />
              <FxField
                label="Outline thickness"
                value={p.thickness}
                min={R.thickness[0]}
                max={R.thickness[1]}
                step={0.5}
                unit="px"
                disabled={pReason('thickness') !== null}
                disabledHint={pReason('thickness') ?? undefined}
                onChange={(v) => setPassages({ thickness: v })}
              />
              <FxField
                label="Trail length"
                value={p.trail}
                min={R.trail[0]}
                max={R.trail[1]}
                step={1}
                unit="words"
                disabled={pReason('trail') !== null}
                disabledHint={pReason('trail') ?? undefined}
                onChange={(v) => setPassages({ trail: v })}
              />
            </FxSection>

            <FxSection
              id="passage-box"
              inert={unused?.passages}
              title="Box, border and shadow"
              summary="Around each source word"
              onReset={() => resetPassages(PASSAGE_BOX_KEYS)}
            >
              <BoxFields e={p} set={setPassages} reason={pReason} />
            </FxSection>

            <FxSection
              id="passage-experimental"
              inert={unused?.passages}
              title="Passage experimental"
              summary="Break the rules"
              onReset={() => resetPassages(PASSAGE_EXPERIMENTAL_KEYS)}
            >
              <p className="cmp-card__note">
                The same range as the changed words, for the source words in their passages.
              </p>
              <ExperimentalFields e={p} set={setPassages} reason={pReason} />
            </FxSection>

            <FxSection
              id="passage-layout"
              inert={unused?.passages}
              title="Passage layout"
              summary={p.tidy ? 'Keep text tidy' : 'Overlaps allowed'}
              onReset={() => setPassages({ tidy: true })}
            >
              <Switch
                label="Keep passage text tidy"
                description="Gives turned, slanted and offset source words the room they need so they never overlap their neighbours. Turn it off to let them overlap on purpose."
                checked={p.tidy}
                onCheckedChange={(v) => setPassages({ tidy: v })}
              />
            </FxSection>
          </>
        )}
      </div>
    </div>
  );
}
