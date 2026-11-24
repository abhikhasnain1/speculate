import { Dialog, Kbd } from '../ui';
import type { Command } from '../ui';
import { SCREEN_SHORTCUTS } from './shortcutCatalog';
import type { CatalogEntry } from './shortcutCatalog';
import { useAllCommands, visibleCommands } from './commands';
import { shellStore } from './shellState';

interface Row {
  id: string;
  title: string;
  shortcut: string;
  /** Where it works, when that is not "everywhere". */
  where?: string;
}

/**
 * Every shortcut, grouped by section. The command registry gives the live ones (so titles and keys never drift) and
 * the catalogue adds the screen-specific ones that are not registered right now, each with where it works.
 */
export function shortcutGroups(
  live: readonly Command[],
  catalogue: readonly CatalogEntry[] = SCREEN_SHORTCUTS,
): Map<string, Row[]> {
  const groups = new Map<string, Row[]>();
  const add = (section: string, row: Row) =>
    groups.set(section, [...(groups.get(section) ?? []), row]);
  const notes = new Map(catalogue.map((c) => [c.id, c]));
  const seen = new Set<string>();
  for (const c of live) {
    if (!c.shortcut) continue;
    seen.add(c.id);
    add(c.section ?? 'General', {
      id: c.id,
      title: c.title,
      shortcut: c.shortcut,
      where: notes.get(c.id)?.where,
    });
  }
  for (const e of catalogue) {
    if (seen.has(e.id)) continue;
    add(e.section, { id: e.id, title: e.title, shortcut: e.shortcut, where: e.where });
  }
  // Not commands: the browser and the menus handle these on the focused item, so they are listed here by hand.
  add('Menus', {
    id: 'menu-shift-f10',
    title: 'Open the menu for the focused item',
    shortcut: 'Shift+F10',
  });
  add('Menus', { id: 'menu-key', title: 'Open the menu for the focused item', shortcut: 'Menu' });
  return groups;
}

/** The shortcut list: used by the sheet (`?`) and by Settings, Shortcuts. */
export function ShortcutList() {
  const all = useAllCommands();
  const groups = shortcutGroups(visibleCommands(all));
  return (
    <div className="sp-shortcuts" data-testid="shortcut-list">
      <p className="t-meta sp-shortcuts__note">
        Shortcuts that belong to one screen say where they work. Single keys do not fire while you
        type in a field.
      </p>
      {[...groups.entries()].map(([section, items]) => (
        <section key={section} aria-label={section}>
          <h3 className="t-label">{section}</h3>
          <dl className="sp-shortcuts__list">
            {items.map((i) => (
              <div key={i.id} className="sp-shortcuts__row">
                <dt>
                  {i.title}
                  {i.where ? (
                    <span className="t-meta sp-shortcuts__where">Works in: {i.where}</span>
                  ) : null}
                </dt>
                <dd>
                  <Kbd shortcut={i.shortcut} />
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}

export function ShortcutSheet() {
  const open = shellStore.use((s) => s.shortcutsOpen);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => shellStore.set({ shortcutsOpen: o })}
      title="Keyboard shortcuts"
      size="md"
    >
      <ShortcutList />
    </Dialog>
  );
}
