import { Icon, Tooltip, cx } from '../ui';
import type { IconName } from '../ui';
import { useRoute } from '../app/router';
import { NAV_GROUPS, NAV_PINNED, NAV_TOP, isActivePath } from './nav';
import { rememberedRoute } from './spaces';
import { useSpaceNavigation } from './useSpaceNavigation';
import type { NavItem } from './nav';
import { useJobs } from './jobs';
import { shellStore } from './shellState';
import { playInteraction } from './sound';
import { IconButton } from '../ui';

export const RAIL_EXPANDED_PX = 220;
export const RAIL_COLLAPSED_PX = 64;

function RailLink({
  item,
  collapsed,
  active,
}: {
  item: NavItem;
  collapsed: boolean;
  active: boolean;
}) {
  const go = useSpaceNavigation();
  const path = useRoute().path;
  const link = (
    <a
      href={`#${active ? item.to : rememberedRoute(item)}`}
      className={cx('sp-rail__item', active && 'is-active', collapsed && 'is-collapsed')}
      aria-current={active ? 'page' : undefined}
      aria-label={collapsed ? item.label : undefined}
      data-testid={`rail-${item.id}`}
      onClick={(e) => {
        playInteraction();
        // A plain click goes where the person last was in that space; modified clicks keep the browser's meaning.
        if (
          e.defaultPrevented ||
          e.button !== 0 ||
          e.ctrlKey ||
          e.metaKey ||
          e.shiftKey ||
          e.altKey
        )
          return;
        e.preventDefault();
        void go(item, path);
      }}
    >
      <span className="sp-rail__bar" aria-hidden="true" />
      <Icon name={item.icon as IconName} size={20} />
      <span className="sp-rail__label">{item.label}</span>
    </a>
  );
  // Collapsed, the label is tiny: a hover tooltip names the space and shows its shortcut.
  return collapsed ? (
    <Tooltip content={item.label} shortcut={item.shortcut} side="right">
      {link}
    </Tooltip>
  ) : (
    link
  );
}

export function JobsRing({ collapsed }: { collapsed: boolean }) {
  const { active } = useJobs();
  const count = active.length;
  const fractions = active.map((j) => j.fraction ?? 0);
  const avg = fractions.length ? fractions.reduce((a, b) => a + b, 0) / fractions.length : 0;
  const R = 9;
  const C = 2 * Math.PI * R;
  const button = (
    <button
      type="button"
      className={cx('sp-rail__item sp-rail__jobs', collapsed && 'is-collapsed')}
      aria-label={count > 0 ? `Jobs: ${count} running` : 'Jobs: none running'}
      data-testid="rail-jobs"
      onClick={() => shellStore.set({ jobsOpen: true })}
    >
      <span className="sp-rail__bar" aria-hidden="true" />
      <span className="sp-rail__ring">
        <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r={R} className="sp-rail__ring-track" />
          {count > 0 ? (
            <circle
              cx="12"
              cy="12"
              r={R}
              className="sp-rail__ring-fill"
              strokeDasharray={`${C * Math.max(avg, 0.06)} ${C}`}
              transform="rotate(-90 12 12)"
            />
          ) : null}
        </svg>
        {count > 0 ? <span className="sp-rail__ring-count">{count}</span> : null}
      </span>
      <span className="sp-rail__label">Jobs</span>
    </button>
  );
  return collapsed ? (
    <Tooltip content={count > 0 ? `Jobs: ${count} running` : 'Jobs'} side="right">
      {button}
    </Tooltip>
  ) : (
    button
  );
}

export function Rail({
  collapsed,
  overlay = false,
  onToggle,
}: {
  collapsed: boolean;
  /** Narrow window: the full sidebar is shown on top of the content. */
  overlay?: boolean;
  onToggle: () => void;
}) {
  const { path } = useRoute();
  return (
    <nav
      className={cx('sp-rail', collapsed && 'is-collapsed', overlay && 'sp-rail--overlay')}
      aria-label="Main"
      style={{ width: collapsed ? RAIL_COLLAPSED_PX : RAIL_EXPANDED_PX }}
    >
      {collapsed ? null : (
        <a
          href="#/"
          className="sp-rail__brand"
          aria-label="Speculate: Welcome"
          data-testid="rail-wordmark"
        >
          {/* data-text feeds the violet and lime plates of the glitch (CSS ::before and ::after) */}
          <span className="sp-rail__wordmark t-display" data-text="Speculate">
            Speculate
          </span>
        </a>
      )}
      <div className="sp-rail__scroll">
        <div className="sp-rail__group sp-rail__group--top">
          {NAV_TOP.map((it) => (
            <RailLink key={it.id} item={it} collapsed={collapsed} active={isActivePath(it, path)} />
          ))}
        </div>
        {NAV_GROUPS.map((g) => (
          <div key={g.id} className="sp-rail__group" role="group" aria-label={g.label}>
            <div className="sp-rail__group-label t-label">{g.label}</div>
            {g.items.map((it) => (
              <RailLink
                key={it.id}
                item={it}
                collapsed={collapsed}
                active={isActivePath(it, path)}
              />
            ))}
          </div>
        ))}
      </div>
      <div className="sp-rail__pinned">
        <JobsRing collapsed={collapsed} />
        {NAV_PINNED.map((it) => (
          <RailLink key={it.id} item={it} collapsed={collapsed} active={isActivePath(it, path)} />
        ))}
        <IconButton
          icon={collapsed ? 'panel-right' : 'panel-left'}
          label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-expanded={overlay ? true : undefined}
          shortcut="Mod+\"
          size={collapsed ? 'lg' : 'sm'}
          className="sp-rail__toggle"
          onClick={onToggle}
        />
      </div>
    </nav>
  );
}
