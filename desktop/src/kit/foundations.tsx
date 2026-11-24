import { useMemo, useState } from 'react';
import {
  EFFECT_PALETTES,
  ICON_NAMES,
  Icon,
  RISO_INKS,
  SearchField,
  Segmented,
  TYPE_SCALE,
  contrast,
  tokens,
  tint,
} from '../ui';
import type { TokenName } from '../ui';
import { Pair, Row, Section } from './kit-parts';

const SURFACES: Array<[TokenName, string]> = [
  ['bg', 'Paper'],
  ['sheet', 'Sheet'],
  ['sunken', 'Sunken'],
];
const INKS: Array<[TokenName, string, TokenName]> = [
  ['ink', 'Ink', 'bg'],
  ['ink-2', 'Ink 2', 'bg'],
  ['ink-3', 'Ink 3', 'bg'],
];
const STATUS = ['success', 'warning', 'danger', 'info'] as const;

function Chip({
  theme,
  token,
  label,
  on,
}: {
  theme: 'light' | 'night';
  token: TokenName;
  label: string;
  on?: TokenName;
}) {
  const value = tokens[theme][token];
  const ratio = on ? contrast(value, tokens[theme][on]) : null;
  return (
    <li className="kit-chip">
      <span className="kit-chip__sw" style={{ background: `var(--${token})` }} aria-hidden="true" />
      <span className="kit-chip__name">{label}</span>
      <code>{token.includes('hairline') || token.includes('soft') ? 'alpha' : value}</code>
      {ratio ? <span className="kit-chip__ratio">{ratio.toFixed(1)}:1</span> : null}
    </li>
  );
}

export function ColourSection() {
  return (
    <Section
      id="colour"
      eyebrow="01 Foundations"
      title="Paper, ink and one loud pink"
      blurb="Warm paper and near-black ink carry the interface. Riso fluorescent pink is the only brand accent: focus, active state and the primary action in studio spaces. Library primaries stay ink."
    >
      <Pair label="Colour tokens">
        <ThemeTokenList />
      </Pair>

      <div className="kit-subhead">Riso ink catalogue</div>
      <p className="kit-note">
        The screen approximations the zine studio uses for ink separations. Dotted outlines mark
        estimates (<code>approx: true</code>).
      </p>
      <ul className="kit-inks">
        {RISO_INKS.map((ink) => (
          <li key={ink.id} className="kit-ink">
            <span
              className={`kit-ink__sw ${ink.approx ? 'is-approx' : ''}`}
              style={{ background: ink.hex }}
            />
            <span className="kit-ink__name">{ink.name}</span>
            <code>{ink.hex}</code>
            <span className="kit-ink__tints" aria-hidden="true">
              {[25, 50, 75].map((t) => (
                <i key={t} style={{ background: tint(ink.hex, t) }} />
              ))}
            </span>
          </li>
        ))}
      </ul>

      <div className="kit-subhead">Effect palettes</div>
      <ul className="kit-palettes">
        {EFFECT_PALETTES.map((p) => (
          <li key={p.id} className="kit-palette">
            <span className="kit-palette__strip">
              {p.colors.map((c) => (
                <i key={c} style={{ background: c }} title={c} />
              ))}
            </span>
            <span className="kit-palette__name">{p.name}</span>
          </li>
        ))}
      </ul>

      <div className="kit-subhead">Overprint</div>
      <div className="kit-overprint" aria-label="Pink, blue and yellow riso inks overprinting">
        <i className="kit-op kit-op--pink" />
        <i className="kit-op kit-op--blue" />
        <i className="kit-op kit-op--yellow" />
        <p className="t-display kit-overprint__text">Three drums, one pass.</p>
      </div>
    </Section>
  );
}

function ThemeTokenList() {
  const [probe, setProbe] = useState<HTMLElement | null>(null);
  const resolved =
    (probe?.closest('[data-theme]')?.getAttribute('data-theme') as 'light' | 'night' | null) ??
    'light';
  return (
    <div ref={setProbe}>
      <div className="kit-subhead kit-subhead--first">Surfaces</div>
      <ul className="kit-chips">
        {SURFACES.map(([t, l]) => (
          <Chip key={t} theme={resolved} token={t} label={l} />
        ))}
      </ul>
      <div className="kit-subhead">Ink (contrast on paper)</div>
      <ul className="kit-chips">
        {INKS.map(([t, l, on]) => (
          <Chip key={t} theme={resolved} token={t} label={l} on={on} />
        ))}
      </ul>
      <div className="kit-subhead">Accent</div>
      <ul className="kit-chips">
        <Chip theme={resolved} token="accent" label="Accent" />
        <Chip theme={resolved} token="accent-text" label="Accent text" on="bg" />
        <Chip theme={resolved} token="focus" label="Focus ring" on="bg" />
      </ul>
      <div className="kit-subhead">Status</div>
      <ul className="kit-status">
        {STATUS.map((s) => (
          <li
            key={s}
            className="kit-status__item"
            style={{ background: `var(--${s}-bg)`, color: `var(--${s}-fg)` }}
          >
            <span className="kit-status__dot" style={{ background: `var(--${s})` }} />
            {s[0]?.toUpperCase()}
            {s.slice(1)}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function TypeSection() {
  return (
    <Section
      id="type"
      eyebrow="02 Foundations"
      title="Four voices"
      blurb="Inter for the interface, Newsreader for reading, Fraunces for titles and zine headings, JetBrains Mono for the mono option. All bundled, all variable, all embedded when printing."
    >
      <Pair label="Type specimens" stack>
        <div className="kit-type">
          <div className="kit-type__hero t-hero">What’s in a sci-fi poem?</div>
          <p className="t-read kit-type__read">
            The ship’s library kept every poem the colony had ever sung, and the long nights made
            scholars of the engineers. They read in the low amber light, and the words moved like
            weather across the page.
          </p>
          <div className="kit-type__row">
            <span className="t-ui" style={{ fontWeight: 600 }}>
              Inter for the interface
            </span>
            <span className="t-mono">JetBrains Mono · 0123456789 {'{ } [ ] =>'}</span>
          </div>
          <ul className="kit-scale">
            {TYPE_SCALE.map((n) => (
              <li key={n} style={{ fontSize: n }}>
                <span className="kit-scale__n">{n}</span>
                <span>Quiet instruments, loud ink</span>
              </li>
            ))}
          </ul>
        </div>
      </Pair>
    </Section>
  );
}

export function IconSection() {
  const [q, setQ] = useState('');
  const [size, setSize] = useState<'20' | '24' | '32'>('24');
  const names = useMemo(() => ICON_NAMES.filter((n) => n.includes(q.trim().toLowerCase())), [q]);
  const nav = [
    'sources',
    'collections',
    'databases',
    'texts',
    'projects',
    'observe',
    'zines',
    'settings',
  ] as const;
  return (
    <Section
      id="icons"
      eyebrow="03 Foundations"
      title="Icons, centred"
      blurb={`${ICON_NAMES.length} original icons on a 24 grid with a 1.75 stroke. Every one is normalised so its bounding box sits dead centre in its frame; a Playwright test measures it.`}
    >
      <Pair label="Navigation icons">
        <Row label="Navigation">
          {nav.map((n) => (
            <span key={n} className="kit-navicon">
              <Icon name={n} size={28} />
              <span>{n}</span>
            </span>
          ))}
        </Row>
      </Pair>
      <div className="kit-iconbar">
        <SearchField value={q} onValueChange={setQ} placeholder="Filter icons" size="sm" />
        <Segmented
          label="Icon size"
          size="sm"
          value={size}
          onValueChange={setSize}
          options={[
            { value: '20', label: '20' },
            { value: '24', label: '24' },
            { value: '32', label: '32' },
          ]}
        />
      </div>
      <Pair label="All icons" stack>
        <ul className="kit-icons">
          {names.map((n) => (
            <li key={n} title={n}>
              <Icon name={n} size={Number(size)} />
              <span>{n}</span>
            </li>
          ))}
        </ul>
      </Pair>
    </Section>
  );
}
