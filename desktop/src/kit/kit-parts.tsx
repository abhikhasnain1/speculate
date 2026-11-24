import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';
import { ThemeScope } from '../ui';
import type { ResolvedTheme } from '../ui';

export type KitMode = 'pair' | 'light' | 'night';

export const ModeContext = createContext<KitMode>('pair');

/** Renders its children once per theme (side by side, or stacked for wide demos). Each copy has its own state. */
export function Pair({
  children,
  stack,
  label,
}: {
  children: ReactNode;
  stack?: boolean;
  label?: string;
}) {
  const mode = useContext(ModeContext);
  const themes: ResolvedTheme[] = mode === 'pair' ? ['light', 'night'] : [mode];
  return (
    <div
      className={`kit-pair ${stack ? 'kit-pair--stack' : ''} ${mode === 'pair' ? '' : 'kit-pair--single'}`}
    >
      {themes.map((t) => (
        <ThemeScope
          key={t}
          theme={t}
          className="kit-panel"
          aria-label={label ? `${label}, ${t === 'light' ? 'light' : 'night'}` : undefined}
        >
          <span className="kit-panel__tag">{t === 'light' ? 'Paper' : 'Night press'}</span>
          <div className="kit-panel__body">{children}</div>
        </ThemeScope>
      ))}
    </div>
  );
}

export function Section({
  id,
  eyebrow,
  title,
  blurb,
  children,
}: {
  id: string;
  eyebrow: string;
  title: string;
  blurb?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} className="kit-section" aria-labelledby={`${id}-h`}>
      <header className="kit-section__head">
        <span className="kit-eyebrow">{eyebrow}</span>
        <h2 id={`${id}-h`} className="kit-section__title">
          {title}
        </h2>
        {blurb ? <p className="kit-section__blurb">{blurb}</p> : null}
      </header>
      {children}
    </section>
  );
}

export function Row({
  label,
  children,
  wrap = true,
}: {
  label?: string;
  children: ReactNode;
  wrap?: boolean;
}) {
  return (
    <div className="kit-row">
      {label ? <span className="t-label kit-row__label">{label}</span> : null}
      <div className={`kit-row__items ${wrap ? '' : 'kit-row__items--nowrap'}`}>{children}</div>
    </div>
  );
}
