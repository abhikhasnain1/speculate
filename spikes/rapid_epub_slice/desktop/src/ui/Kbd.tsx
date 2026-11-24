import { cx } from './cx';

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform ?? '');

/** Split "Ctrl+Shift+X" / "Mod+K" into display keys. `Mod` is Ctrl on Windows and Linux. */
export function shortcutKeys(shortcut: string): string[] {
  return shortcut
    .split('+')
    .map((k) => k.trim())
    .filter(Boolean)
    .map((k) => {
      if (k === 'Mod') return MAC ? '⌘' : 'Ctrl';
      if (k === 'Del') return 'Delete';
      return k;
    });
}

export function Kbd({ shortcut, className }: { shortcut: string; className?: string }) {
  const keys = shortcutKeys(shortcut);
  return (
    <span className={cx('sp-kbd', className)}>
      <span className="sp-sr-only">{keys.join(' plus ')}</span>
      {keys.map((k, i) => (
        <kbd key={`${k}-${i}`} aria-hidden="true">
          {k}
        </kbd>
      ))}
    </span>
  );
}
