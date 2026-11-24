import type { IconName } from '../ui';

export interface NavItem {
  id: string;
  label: string;
  icon: IconName;
  /** Hash path the item opens. */
  to: string;
  /** Path prefixes that make the item active. */
  match: readonly string[];
  shortcut?: string;
}

export interface NavGroup {
  id: string;
  label: string;
  items: readonly NavItem[];
}

/** Projects sits on its own, first in the sidebar. */
export const NAV_TOP: readonly NavItem[] = [
  {
    id: 'projects',
    label: 'Projects',
    icon: 'projects',
    to: '/projects',
    match: ['/projects'],
    shortcut: 'Mod+9',
  },
];

export const NAV_GROUPS: readonly NavGroup[] = [
  {
    id: 'library',
    label: 'Library',
    items: [
      {
        id: 'sources',
        label: 'Sources',
        icon: 'sources',
        to: '/sources',
        match: ['/sources'],
        shortcut: 'Mod+1',
      },
      {
        id: 'collections',
        label: 'Collections',
        icon: 'collections',
        to: '/collections',
        match: ['/collections'],
        shortcut: 'Mod+2',
      },
      {
        id: 'databases',
        label: 'Databases',
        icon: 'databases',
        to: '/databases',
        match: ['/databases'],
        shortcut: 'Mod+3',
      },
    ],
  },
  {
    id: 'write',
    label: 'Write',
    items: [
      {
        id: 'texts',
        label: 'Texts',
        icon: 'texts',
        to: '/texts',
        match: ['/texts'],
        shortcut: 'Mod+4',
      },
      {
        id: 'compose',
        label: 'Compose',
        icon: 'compose',
        to: '/compose',
        match: ['/compose'],
        shortcut: 'Mod+5',
      },
    ],
  },
  {
    id: 'explore',
    label: 'Explore',
    items: [
      {
        id: 'observe',
        label: 'Observe',
        icon: 'observe',
        to: '/observe',
        match: ['/observe'],
        shortcut: 'Mod+6',
      },
      {
        id: 'groups',
        label: 'Groups',
        icon: 'layers',
        to: '/groups',
        match: ['/groups'],
        shortcut: 'Mod+8',
      },
    ],
  },
  {
    id: 'publish',
    label: 'Publish',
    items: [
      {
        id: 'zines',
        label: 'Zines',
        icon: 'zines',
        to: '/zines',
        match: ['/zines', '/print'],
        shortcut: 'Mod+7',
      },
    ],
  },
];

export const NAV_PINNED: readonly NavItem[] = [
  { id: 'trash', label: 'Trash', icon: 'trash', to: '/trash', match: ['/trash'] },
  {
    id: 'settings',
    label: 'Settings',
    icon: 'settings',
    to: '/settings',
    match: ['/settings'],
    shortcut: 'Mod+,',
  },
  { id: 'wiki', label: 'Wiki', icon: 'help', to: '/wiki', match: ['/wiki'] },
];

export function isActivePath(item: NavItem, path: string): boolean {
  return item.match.some((m) => path === m || path.startsWith(`${m}/`));
}

/** The "space" shown in the window title: the name of the rail item the path belongs to. */
export function spaceFor(path: string): string {
  const all = [...NAV_TOP, ...NAV_GROUPS.flatMap((g) => g.items), ...NAV_PINNED];
  for (const item of all) if (isActivePath(item, path)) return item.label;
  if (path === '/search') return 'Search';
  return 'Welcome';
}

/** The sections of Settings, in order. The palette jumps to one with `#/settings?section=<id>`. */
export const SETTINGS_SECTIONS: readonly { id: string; label: string }[] = [
  { id: 'appearance', label: 'Appearance' },
  { id: 'sound', label: 'Sound' },
  { id: 'models', label: 'Models' },
  { id: 'data', label: 'Data' },
  { id: 'tags', label: 'Tags' },
  { id: 'shortcuts', label: 'Shortcuts' },
  { id: 'about', label: 'About' },
];
