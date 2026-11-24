import type { ReactNode } from 'react';
import type { IconName } from './icons';

/** A command in the registry: the Ctrl+K palette, shortcut sheet and menus all read from this. */
export interface Command {
  id: string;
  title: string;
  /** Palette section heading, e.g. "Navigate", "Library", "Compose". */
  section?: string;
  subtitle?: string;
  icon?: IconName;
  /** Shortcut chord for display and binding, e.g. "Mod+K". */
  shortcut?: string;
  keywords?: readonly string[];
  /** When present and false the command is hidden; when `disabledReason` is set it is shown disabled with the reason. */
  when?: () => boolean;
  disabledReason?: string;
  run: () => void | Promise<void>;
}

export interface HeaderFilterChip {
  id: string;
  label: string;
  active: boolean;
  onToggle: () => void;
  /** Optional count shown in the chip. */
  count?: number;
}

export interface HeaderView {
  value: 'list' | 'grid';
  onChange: (v: 'list' | 'grid') => void;
}

export interface HeaderSort {
  value: string;
  direction: 'asc' | 'desc';
  options: ReadonlyArray<{ value: string; label: string }>;
  onChange: (value: string, direction: 'asc' | 'desc') => void;
  /** Sort orders that have no direction (a hand-made order): the direction button is disabled and says why. */
  directionDisabledReason?: string;
}

export interface HeaderPrimary {
  /** One verb per action: Import, New, Open, Embed, Export, Delete. */
  label: string;
  icon?: IconName;
  onClick: () => void;
  shortcut?: string;
  disabledReason?: string;
  /** Studio spaces use the accent. */
  variant?: 'primary' | 'accent';
}

/** Every screen has the same header; routes describe it as data and the shell renders one PageHeader. */
export interface HeaderSpec {
  title: string;
  /** One line. */
  subtitle?: string;
  search?: { value: string; onChange: (v: string) => void; placeholder?: string };
  filters?: readonly HeaderFilterChip[];
  view?: HeaderView;
  sort?: HeaderSort;
  primary?: HeaderPrimary;
  /** Extra header content for studio screens (breadcrumb, save status). */
  extra?: ReactNode;
}

/** What each route module exports. */
export interface Screen {
  header?: HeaderSpec;
  /** Studio chrome (paper canvas, floating palettes, focus mode) instead of library chrome. */
  studio?: boolean;
  commands?: readonly Command[];
}
