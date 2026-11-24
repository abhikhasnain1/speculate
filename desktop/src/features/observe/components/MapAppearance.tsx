import { useEffect, useState } from 'react';
import { Button, Popover } from '../../../ui';
import { contrast } from '../../../ui/color';
import { lightTokens, nightTokens } from '../../../ui/tokens';
import {
  AXIS_PRESETS,
  GRADIENT_PRESETS,
  MARKER_SHAPES,
  SHAPE_NAMES,
  STATE_PRESETS,
  cleanHex,
  axisNote,
  backgroundNote,
  gradientNote,
  outlineNote,
  paletteNote,
  isDefaultAppearance,
  pointsNote,
  sampleStops,
  shapeNote,
  type AppearanceContext,
  type AppearanceNote,
  type MapAppearance,
} from '../lib/appearance';
import { BACKGROUND_PRESETS, CATEGORY_PALETTES, isColourBlindSafe } from '../lib/mapPalettes';
import { rankGradientCss } from '../lib/palette';
import { useMapStyle } from '../lib/useMapStyle';
import { useObserveStore } from '../store';
import { ResultMarker } from './ResultMarker';

/**
 * A colour choice: pleasing presets first, then a custom colour. `value` null is "Default" (the theme's own colour) when
 * `allowDefault` is set. A custom colour that would be hard to see on the surface gets a plain-words hint.
 */
function ColourChoice({
  label,
  value,
  presets,
  allowDefault,
  onChange,
  surface,
  minContrast = 3,
  testid,
}: {
  label: string;
  value: string | null;
  presets: readonly { hex: string; name: string }[];
  allowDefault?: boolean;
  onChange: (hex: string | null) => void;
  /** The surface the colour sits on (for the contrast hint). */
  surface: string;
  minContrast?: number;
  testid: string;
}) {
  const isPreset = value !== null && presets.some((p) => p.hex === value);
  const custom = value !== null && !isPreset;
  const [text, setText] = useState(value ?? '');
  useEffect(() => {
    setText((t) => (cleanHex(t) === value ? t : (value ?? '')));
  }, [value]);
  const faint = value !== null && contrast(value, surface) < minContrast;
  return (
    <div className="sp-obs-mapstyle__field" role="group" aria-label={label} data-testid={testid}>
      <span className="sp-obs-mapstyle__label t-label">{label}</span>
      <div className="sp-obs-mapstyle__swatches">
        {allowDefault ? (
          <button
            type="button"
            className="sp-obs-mapstyle__sw sp-obs-mapstyle__sw--default"
            aria-pressed={value === null}
            aria-label={`${label}: default`}
            title="Default (follows the theme)"
            onClick={() => onChange(null)}
          >
            <span aria-hidden="true">A</span>
          </button>
        ) : null}
        {presets.map((p) => (
          <button
            key={p.hex}
            type="button"
            className="sp-obs-mapstyle__sw"
            style={{ background: p.hex }}
            aria-pressed={value === p.hex}
            aria-label={`${label}: ${p.name}`}
            title={p.name}
            onClick={() => onChange(p.hex)}
          />
        ))}
        <label
          className="sp-obs-mapstyle__sw sp-obs-mapstyle__sw--custom"
          data-active={custom ? 'true' : undefined}
          style={custom ? { background: value } : undefined}
          title="Custom colour"
        >
          <span className="sp-sr-only">{`${label}: custom colour`}</span>
          <input
            type="color"
            value={value ?? '#888888'}
            onChange={(e) => {
              setText(e.target.value);
              onChange(e.target.value);
            }}
            data-testid={`${testid}-custom`}
          />
          <span aria-hidden="true">{custom ? '' : '+'}</span>
        </label>
        <input
          className="sp-obs-mapstyle__hex"
          aria-label={`${label}: hex colour`}
          spellCheck={false}
          maxLength={7}
          placeholder="#rrggbb"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            const hex = cleanHex(e.target.value);
            if (hex) onChange(hex);
          }}
          onBlur={() => setText(value ?? '')}
        />
      </div>
      {faint ? (
        <p className="sp-obs-mapstyle__hint t-meta" role="status">
          This colour is faint on this theme.
        </p>
      ) : null}
    </div>
  );
}

/** What a setting colours and whether it is visible now, in two short lines under the setting's heading. */
function Note({ note, testid }: { note: AppearanceNote; testid: string }) {
  return (
    <p className="sp-obs-mapstyle__what t-meta" data-testid={testid} data-showing={note.showing}>
      {note.what} <span className="sp-obs-mapstyle__state">{note.state}</span>
    </p>
  );
}

function ShapeGlyph({ shape, fill }: { shape: (typeof MARKER_SHAPES)[number]; fill: string }) {
  return (
    <svg width={32} height={30} aria-hidden="true">
      <ResultMarker x={16} y={15} rank={1} total={2} fill={fill} numbered shape={shape} />
    </svg>
  );
}

function MapAppearanceBody({ context }: { context: AppearanceContext }) {
  const style = useMapStyle();
  const a = style.appearance;
  const set = useObserveStore((s) => s.setAppearance);
  const reset = useObserveStore((s) => s.resetAppearance);
  const tk = style.theme === 'night' ? nightTokens : lightTokens;
  const patch = (p: Partial<MapAppearance>) => set(p);
  const stateColours: [string, 'hover' | 'selected' | 'plain'][] = [
    ['Hover ring', 'hover'],
    ['Selection ring', 'selected'],
    ['Plain points', 'plain'],
  ];
  return (
    <div className="sp-obs-mapstyle" data-testid="map-appearance">
      <section className="sp-obs-mapstyle__sec" aria-label="Category colours">
        <h3 className="sp-obs-mapstyle__h t-label">Category colours</h3>
        <Note note={paletteNote(context)} testid="note-palette" />
        <div className="sp-obs-mapstyle__pals" role="group" aria-label="Category palettes">
          {CATEGORY_PALETTES.map((p) => {
            const colours = p[style.theme];
            const safe = isColourBlindSafe(colours);
            return (
              <button
                key={p.id}
                type="button"
                className="sp-obs-mapstyle__pal"
                aria-pressed={a.palette === p.id}
                data-testid={`palette-${p.id}`}
                onClick={() => patch({ palette: p.id })}
              >
                <span className="sp-obs-mapstyle__pal-top">
                  <span className="sp-obs-mapstyle__pal-name">{p.name}</span>
                  {safe ? (
                    <span
                      className="sp-obs-mapstyle__pal-tag t-meta"
                      data-testid="palette-safe-badge"
                    >
                      Colour-blind safe
                    </span>
                  ) : null}
                </span>
                <span className="sp-obs-mapstyle__pal-dots" aria-hidden="true">
                  {colours.slice(0, 8).map((c, i) => (
                    <span key={i} className="sp-obs-mapstyle__pal-dot" style={{ background: c }} />
                  ))}
                </span>
                <span className="sp-obs-mapstyle__pal-note t-meta">{p.note}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="sp-obs-mapstyle__sec" aria-label="Background">
        <h3 className="sp-obs-mapstyle__h t-label">Background</h3>
        <Note note={backgroundNote()} testid="note-background" />
        <div className="sp-obs-mapstyle__swatches" role="group" aria-label="Background presets">
          {BACKGROUND_PRESETS.map((b) => (
            <button
              key={b.id}
              type="button"
              className="sp-obs-mapstyle__sw sp-obs-mapstyle__sw--wide"
              style={{ background: b[style.theme] }}
              aria-pressed={a.background === b.id}
              aria-label={`Background: ${b.name}`}
              title={b.name}
              data-testid={`background-${b.id}`}
              onClick={() => patch({ background: b.id })}
            />
          ))}
        </div>
      </section>

      <section className="sp-obs-mapstyle__sec" aria-label="Region outlines">
        <h3 className="sp-obs-mapstyle__h t-label">Region outlines</h3>
        <Note note={outlineNote(context)} testid="note-outline" />
        <ColourChoice
          label="Outline colour"
          value={a.outline}
          presets={STATE_PRESETS}
          allowDefault
          surface={style.background ?? tk.sheet}
          testid="colour-outline"
          onChange={(hex) => patch({ outline: hex })}
        />
      </section>

      <section className="sp-obs-mapstyle__sec" aria-label="Gradient">
        <h3 className="sp-obs-mapstyle__h t-label">Result gradient</h3>
        <Note note={gradientNote(context)} testid="note-gradient" />
        <div className="sp-obs-mapstyle__grid" role="group" aria-label="Gradient presets">
          {GRADIENT_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              className="sp-obs-mapstyle__opt"
              aria-pressed={a.gradient === p.id}
              data-testid={`gradient-${p.id}`}
              onClick={() => patch({ gradient: p.id })}
            >
              <span
                className="sp-obs-mapstyle__bar"
                style={{ background: rankGradientCss(style.theme, sampleStops(p[style.theme], 6)) }}
                aria-hidden="true"
              />
              <span>{p.name}</span>
            </button>
          ))}
          <button
            type="button"
            className="sp-obs-mapstyle__opt"
            aria-pressed={a.gradient === 'custom'}
            data-testid="gradient-custom"
            onClick={() => patch({ gradient: 'custom' })}
          >
            <span
              className="sp-obs-mapstyle__bar"
              style={{
                background: `linear-gradient(90deg, ${a.customGradient.best}, ${a.customGradient.last})`,
              }}
              aria-hidden="true"
            />
            <span>Custom</span>
          </button>
        </div>
        {a.gradient === 'custom' ? (
          <div className="sp-obs-mapstyle__pair">
            <ColourChoice
              label="Best result"
              value={a.customGradient.best}
              presets={STATE_PRESETS}
              surface={tk.sheet}
              minContrast={2}
              testid="custom-best"
              onChange={(hex) =>
                hex && patch({ customGradient: { ...a.customGradient, best: hex } })
              }
            />
            <ColourChoice
              label="Last result"
              value={a.customGradient.last}
              presets={STATE_PRESETS}
              surface={tk.sheet}
              minContrast={2}
              testid="custom-last"
              onChange={(hex) =>
                hex && patch({ customGradient: { ...a.customGradient, last: hex } })
              }
            />
          </div>
        ) : null}
      </section>

      <section className="sp-obs-mapstyle__sec" aria-label="Axis colours">
        <h3 className="sp-obs-mapstyle__h t-label">Axis colours</h3>
        <Note note={axisNote(context)} testid="note-axis" />
        <div className="sp-obs-mapstyle__grid" role="group" aria-label="Axis presets">
          {AXIS_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              className="sp-obs-mapstyle__opt"
              aria-pressed={a.axis === p.id}
              data-testid={`axis-${p.id}`}
              onClick={() => patch({ axis: p.id })}
            >
              <span
                className="sp-obs-mapstyle__bar"
                style={{
                  background: `linear-gradient(90deg, ${p.negative}, ${tk['ink-3']}, ${p.positive})`,
                }}
                aria-hidden="true"
              />
              <span>{p.name}</span>
            </button>
          ))}
          <button
            type="button"
            className="sp-obs-mapstyle__opt"
            aria-pressed={a.axis === 'custom'}
            data-testid="axis-custom"
            onClick={() => patch({ axis: 'custom' })}
          >
            <span
              className="sp-obs-mapstyle__bar"
              style={{
                background: `linear-gradient(90deg, ${a.customAxis.negative}, ${tk['ink-3']}, ${a.customAxis.positive})`,
              }}
              aria-hidden="true"
            />
            <span>Custom</span>
          </button>
        </div>
        {a.axis === 'custom' ? (
          <div className="sp-obs-mapstyle__pair">
            <ColourChoice
              label="Low end"
              value={a.customAxis.negative}
              presets={STATE_PRESETS}
              surface={tk.sheet}
              minContrast={2}
              testid="custom-low"
              onChange={(hex) => hex && patch({ customAxis: { ...a.customAxis, negative: hex } })}
            />
            <ColourChoice
              label="High end"
              value={a.customAxis.positive}
              presets={STATE_PRESETS}
              surface={tk.sheet}
              minContrast={2}
              testid="custom-high"
              onChange={(hex) => hex && patch({ customAxis: { ...a.customAxis, positive: hex } })}
            />
          </div>
        ) : null}
      </section>

      <section className="sp-obs-mapstyle__sec" aria-label="Marker shape">
        <h3 className="sp-obs-mapstyle__h t-label">Marker shape</h3>
        <Note note={shapeNote(context)} testid="note-shape" />
        <div className="sp-obs-mapstyle__shapes" role="group" aria-label="Marker shapes">
          {MARKER_SHAPES.map((s) => (
            <button
              key={s}
              type="button"
              className="sp-obs-mapstyle__shape"
              aria-pressed={a.shape === s}
              aria-label={SHAPE_NAMES[s]}
              title={SHAPE_NAMES[s]}
              data-testid={`shape-${s}`}
              onClick={() => patch({ shape: s })}
            >
              <ShapeGlyph shape={s} fill={style.stops[2]!} />
            </button>
          ))}
        </div>
      </section>

      <section className="sp-obs-mapstyle__sec" aria-label="Marker colours">
        <h3 className="sp-obs-mapstyle__h t-label">Marker colours</h3>
        <Note note={pointsNote(context)} testid="note-points" />
        {stateColours.map(([label, key]) => (
          <ColourChoice
            key={key}
            label={label}
            value={a[key]}
            presets={STATE_PRESETS}
            allowDefault
            surface={tk.sheet}
            testid={`colour-${key}`}
            onChange={(hex) => patch({ [key]: hex } as Partial<MapAppearance>)}
          />
        ))}
        <p className="sp-obs-mapstyle__note t-meta">
          Numbers on result markers always turn black or white, whichever reads better on the
          colour.
        </p>
      </section>

      <div className="sp-obs-mapstyle__foot">
        <Button
          size="sm"
          variant="secondary"
          onClick={reset}
          disabledReason={isDefaultAppearance(a) ? 'Already the defaults' : undefined}
          data-testid="map-appearance-reset"
        >
          Reset to defaults
        </Button>
      </div>
    </div>
  );
}

/** The "Map appearance" button of the viewer toolbar and its popover. The choices are shared by the 3D map and the Positions view. */
/** `compact`: the palette icon alone (its name and tooltip stay), for a toolbar with little room. */
export function MapAppearanceButton({
  compact = false,
  context,
}: {
  compact?: boolean;
  /** What the map shows now, so the panel can say when a setting has nothing to colour. */
  context: AppearanceContext;
}) {
  return (
    <Popover
      label="Map appearance"
      side="bottom"
      align="start"
      className="sp-obs-mapstyle-pop"
      trigger={
        <Button
          size="sm"
          variant="secondary"
          icon="palette"
          aria-label="Appearance"
          title="Map appearance"
          data-testid="map-appearance-open"
        >
          {compact ? null : 'Appearance'}
        </Button>
      }
    >
      <MapAppearanceBody context={context} />
    </Popover>
  );
}
