import { NAV_GROUPS, NAV_PINNED, NAV_TOP } from '../../shell/nav';
import { SCREEN_SHORTCUTS } from '../../shell/shortcutCatalog';

/**
 * Shortcuts the shell registers itself (see `shellCommands` in src/shell/Shell.tsx). The navigation ones come from
 * nav.ts and the per-screen ones from shortcutCatalog.ts, so only these few are written here; a unit test checks each
 * one still exists in Shell.tsx.
 */
export const SHELL_SHORTCUTS: readonly { shortcut: string; title: string }[] = [
  { shortcut: 'Mod+K', title: 'Open the command palette' },
  { shortcut: 'Mod+Shift+F', title: 'Search your library' },
  { shortcut: 'Mod+\\', title: 'Show or hide the sidebar' },
  { shortcut: 'Mod+I', title: 'Import sources' },
  { shortcut: '?', title: 'Show the keyboard shortcuts' },
  { shortcut: 'F1', title: 'Open this Wiki' },
];

const cell = (s: string) => s.split('|').join('\\|');
const kbd = (s: string) => `[[${s}]]`;

function table(rows: readonly (readonly [string, string, string?])[], withWhere: boolean): string {
  const head = withWhere
    ? '| Keys | What it does | Where |\n|---|---|---|'
    : '| Keys | What it does |\n|---|---|';
  const body = rows.map(([k, t, w]) =>
    withWhere ? `| ${kbd(k)} | ${cell(t)} | ${cell(w ?? '')} |` : `| ${kbd(k)} | ${cell(t)} |`,
  );
  return [head, ...body].join('\n');
}

/** Markdown for the generated part of "Keyboard shortcuts". Never goes stale: it reads the real tables. */
export function shortcutsMarkdown(): string {
  const parts: string[] = [];
  parts.push(
    '## Everywhere',
    table(
      SHELL_SHORTCUTS.map((s) => [s.shortcut, s.title] as const),
      false,
    ),
  );
  const nav = [...NAV_TOP, ...NAV_GROUPS.flatMap((g) => g.items), ...NAV_PINNED]
    .filter((i) => i.shortcut)
    .map((i) => [i.shortcut!, `Go to ${i.label}`] as const);
  parts.push('## Going places', table(nav, false));
  const sections = new Map<string, (readonly [string, string, string])[]>();
  for (const e of SCREEN_SHORTCUTS) {
    const rows = sections.get(e.section) ?? [];
    rows.push([e.shortcut, e.title, e.where] as const);
    sections.set(e.section, rows);
  }
  for (const [section, rows] of sections) parts.push(`## ${section}`, table(rows, true));
  parts.push(
    '> Single-key shortcuts do not fire while you are typing in a field. Menus open from the keyboard with [[Shift+F10]] or the Menu key.',
  );
  return parts.join('\n\n');
}
