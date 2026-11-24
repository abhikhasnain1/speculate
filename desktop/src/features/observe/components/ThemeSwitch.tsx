import { IconButton, Switch } from '../../../ui';
import type { MapGrouping } from '../../../api/types';

export const THEME_LABEL = 'Group by theme';
export const THEME_ASIDE = "set each book's own flavour aside";
/** What the switch does, in plain words, and what it leaves alone. Also its tooltip. */
export const THEME_HELP =
  "Group by theme (set each book's own flavour aside): the map is arranged by what passages are about rather than by which book they come from. Only the arrangement and the regions change. Searches still rank by the real meaning.";
/** Why the switch is off for a database that has one source. */
export const THEME_ONE_SOURCE =
  'Group by theme needs at least two sources: with one, there is no book flavour to set aside.';

/** The reason the switch cannot be used for a database of `sources` sources, or '' when it can. */
export function themeDisabledReason(sources: number): string {
  return sources < 2 ? THEME_ONE_SOURCE : '';
}

/**
 * The "Group by theme" switch. With room (a wide toolbar) it is a labelled switch, and wider still it adds the
 * plain-words aside. Without, it is one pressed-or-not icon among the view controls (its name and the long help are its
 * tooltip), so the toolbar keeps the shape the other options give it.
 */
export function ThemeSwitch({
  grouping,
  onChange,
  sources,
  compact = false,
  showAside = false,
}: {
  grouping: MapGrouping;
  onChange: (next: MapGrouping) => void;
  /** How many sources the database holds. */
  sources: number;
  compact?: boolean;
  showAside?: boolean;
}) {
  const reason = themeDisabledReason(sources);
  const on = grouping === 'theme' && !reason;
  const toggle = () => onChange(on ? 'source' : 'theme');
  if (compact)
    return (
      <span className="sp-obs-theme" data-testid="theme-switch" data-on={on}>
        <IconButton
          icon="sparkles"
          size="md"
          label={reason ? `${THEME_LABEL}: ${reason}` : `${THEME_LABEL}. ${THEME_HELP}`}
          pressed={on}
          disabledReason={reason || undefined}
          onClick={toggle}
          data-testid="theme-toggle"
        />
      </span>
    );
  return (
    <span
      className="sp-obs-theme"
      data-testid="theme-switch"
      data-on={on}
      title={reason || THEME_HELP}
    >
      <Switch
        className="sp-obs-theme__switch"
        checked={on}
        disabled={Boolean(reason)}
        onCheckedChange={toggle}
        label={THEME_LABEL}
        description={
          reason ? (
            <span className="sp-obs-theme__aside">One source: nothing to set aside</span>
          ) : showAside ? (
            <span className="sp-obs-theme__aside">
              {on ? 'Searches are unchanged' : `(${THEME_ASIDE})`}
            </span>
          ) : undefined
        }
      />
    </span>
  );
}
