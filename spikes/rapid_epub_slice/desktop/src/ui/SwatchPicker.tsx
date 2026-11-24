import { useState } from 'react';
import { HexColorPicker } from 'react-colorful';
import { EFFECT_PALETTES } from './tokens';
import { RISO_INKS } from './riso';
import { Button } from './Button';
import { cx } from './cx';

export interface SwatchPickerProps {
  value: string;
  onChange: (hex: string) => void;
  /** Recently used colours (most recent first). The caller persists them. */
  recent?: readonly string[];
  /** Restrict to riso inks (riso mode): the free picker and hex input are hidden. */
  inkOnly?: boolean;
  label?: string;
  className?: string;
}

const HEX = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function normaliseHex(input: string): string | null {
  const m = HEX.exec(input.trim());
  if (!m) return null;
  let h = (m[1] as string).toLowerCase();
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  return `#${h}`;
}

function Swatch({
  hex,
  name,
  selected,
  onPick,
}: {
  hex: string;
  name: string;
  selected: boolean;
  onPick: (hex: string) => void;
}) {
  return (
    <button
      type="button"
      className={cx('sp-swatch', selected && 'is-selected')}
      style={{ background: hex }}
      aria-label={name}
      aria-pressed={selected}
      title={name}
      onClick={() => onPick(hex)}
    />
  );
}

/** Effect palettes, riso inks, recent colours, and a free picker with hex entry. */
export function SwatchPicker({
  value,
  onChange,
  recent = [],
  inkOnly,
  label = 'Colour',
  className,
}: SwatchPickerProps) {
  const [hex, setHex] = useState(value);
  const [showPicker, setShowPicker] = useState(false);
  const current = value.toLowerCase();

  const commit = (v: string) => {
    setHex(v);
    onChange(v);
  };

  return (
    <div className={cx('sp-swatches', className)} role="group" aria-label={label}>
      <section>
        <h3 className="t-label">Riso inks</h3>
        <div className="sp-swatches__row">
          {RISO_INKS.map((ink) => (
            <Swatch
              key={ink.id}
              hex={ink.hex}
              name={ink.name}
              selected={current === ink.hex}
              onPick={commit}
            />
          ))}
        </div>
      </section>
      {inkOnly ? (
        <p className="sp-swatches__note">
          Riso prints only your inks, so there is no hex box: a colour is matched to the nearest
          ink.
        </p>
      ) : (
        <>
          <section>
            <h3 className="t-label">Palettes</h3>
            <div className="sp-swatches__palettes">
              {EFFECT_PALETTES.map((p) => (
                <div key={p.id} className="sp-swatches__palette" role="group" aria-label={p.name}>
                  <span className="sp-swatches__pname">{p.name}</span>
                  <span className="sp-swatches__prow">
                    {p.colors.map((c) => (
                      <Swatch
                        key={c}
                        hex={c}
                        name={`${p.name} ${c}`}
                        selected={current === c}
                        onPick={commit}
                      />
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </section>
          {recent.length ? (
            <section>
              <h3 className="t-label">Recent</h3>
              <div className="sp-swatches__row">
                {recent.slice(0, 10).map((c) => (
                  <Swatch
                    key={c}
                    hex={c}
                    name={`Recent ${c}`}
                    selected={current === c.toLowerCase()}
                    onPick={commit}
                  />
                ))}
              </div>
            </section>
          ) : null}
          <section className="sp-swatches__custom">
            <div className="sp-swatches__hexrow">
              <span
                className="sp-swatches__chip"
                style={{ background: value }}
                aria-hidden="true"
              />
              <input
                className="sp-swatches__hex t-mono"
                aria-label="Hex colour"
                value={hex}
                spellCheck={false}
                onChange={(e) => {
                  setHex(e.target.value);
                  const n = normaliseHex(e.target.value);
                  if (n) onChange(n);
                }}
                onBlur={() => setHex(normaliseHex(hex) ?? value)}
              />
              <Button
                size="sm"
                variant="ghost"
                iconRight={showPicker ? 'chevron-up' : 'chevron-down'}
                onClick={() => setShowPicker((s) => !s)}
                aria-expanded={showPicker}
              >
                Custom
              </Button>
            </div>
            {showPicker ? (
              <HexColorPicker
                color={value}
                onChange={(c) => {
                  setHex(c);
                  onChange(c);
                }}
              />
            ) : null}
          </section>
        </>
      )}
    </div>
  );
}
