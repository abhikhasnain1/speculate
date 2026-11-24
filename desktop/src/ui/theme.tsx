import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { HTMLAttributes, ReactNode } from 'react';

export type ThemePreference = 'system' | 'light' | 'night';
export type ResolvedTheme = 'light' | 'night';

export function resolveTheme(pref: ThemePreference, systemDark: boolean): ResolvedTheme {
  if (pref === 'system') return systemDark ? 'night' : 'light';
  return pref;
}

function prefersDark(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
    : false;
}

/** Apply a theme preference to <html data-theme>. Returns the resolved theme. */
export function applyTheme(
  pref: ThemePreference,
  root: HTMLElement = document.documentElement,
): ResolvedTheme {
  const resolved = resolveTheme(pref, prefersDark());
  root.setAttribute('data-theme', resolved);
  root.setAttribute('data-theme-pref', pref);
  return resolved;
}

/** Apply the in-app reduced-motion setting (the OS setting is handled in CSS). */
export function applyMotion(reduced: boolean, root: HTMLElement = document.documentElement): void {
  if (reduced) root.setAttribute('data-motion', 'reduced');
  else root.removeAttribute('data-motion');
}

/** Follow the OS theme while the preference is "system". Returns an unsubscribe function. */
export function watchSystemTheme(
  pref: ThemePreference,
  root: HTMLElement = document.documentElement,
): () => void {
  applyTheme(pref, root);
  if (pref !== 'system' || typeof window.matchMedia !== 'function') return () => undefined;
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const onChange = () => applyTheme('system', root);
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
}

/** Overlays portal into the nearest ThemeScope so a scoped theme (the kit shows both at once) reaches them. */
const PortalContext = createContext<HTMLElement | null>(null);

export function usePortalContainer(): HTMLElement | undefined {
  return useContext(PortalContext) ?? undefined;
}

export interface ThemeScopeProps extends HTMLAttributes<HTMLDivElement> {
  theme: ResolvedTheme;
  children?: ReactNode;
}

export function ThemeScope({ theme, children, className, ...rest }: ThemeScopeProps) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  return (
    <div
      data-theme={theme}
      className={className ? `sp-theme ${className}` : 'sp-theme'}
      ref={setEl}
      {...rest}
    >
      <PortalContext.Provider value={el}>{children}</PortalContext.Provider>
    </div>
  );
}

export function useThemePreference(initial: ThemePreference = 'system') {
  const [pref, setPref] = useState<ThemePreference>(initial);
  useEffect(() => watchSystemTheme(pref), [pref]);
  const set = useCallback((p: ThemePreference) => setPref(p), []);
  return useMemo(() => ({ pref, setPref: set }), [pref, set]);
}
