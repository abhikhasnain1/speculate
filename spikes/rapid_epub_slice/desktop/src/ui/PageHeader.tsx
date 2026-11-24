import type { HeaderSpec } from './contract';
import { Button } from './Button';
import { Segmented } from './Segmented';
import { SearchField } from './SearchField';
import { Select } from './Select';
import { IconButton } from './IconButton';
import { Icon } from './icons';
import { cx } from './cx';

export interface PageHeaderProps {
  spec: HeaderSpec;
  studio?: boolean;
  className?: string;
}

/** The one header every screen shares: title + subtitle, search, filter chips, view and sort, primary action. */
export function PageHeader({ spec, studio, className }: PageHeaderProps) {
  const { title, subtitle, search, filters, view, sort, primary, extra } = spec;
  return (
    <header className={cx('sp-pageheader', studio && 'sp-pageheader--studio', className)}>
      <div className="sp-pageheader__top">
        <div className="sp-pageheader__titles">
          <h1 className="sp-pageheader__title t-title">{title}</h1>
          {subtitle ? <p className="sp-pageheader__sub">{subtitle}</p> : null}
        </div>
        <div className="sp-pageheader__tools">
          {extra}
          {primary ? (
            <Button
              variant={primary.variant ?? (studio ? 'accent' : 'primary')}
              icon={primary.icon}
              shortcut={primary.shortcut}
              disabledReason={primary.disabledReason}
              onClick={primary.onClick}
            >
              {primary.label}
            </Button>
          ) : null}
        </div>
      </div>
      {search || (filters && filters.length) || view || sort ? (
        <div className="sp-pageheader__bar">
          {search ? (
            <SearchField
              className="sp-pageheader__search"
              value={search.value}
              onValueChange={search.onChange}
              placeholder={search.placeholder ?? 'Search'}
              bindShortcut
            />
          ) : null}
          {filters && filters.length ? (
            <div className="sp-pageheader__chips" role="group" aria-label="Filters">
              {filters.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={cx('sp-chip', f.active && 'sp-chip--on')}
                  aria-pressed={f.active}
                  onClick={f.onToggle}
                >
                  {f.active ? <Icon name="check" size={14} /> : null}
                  {f.label}
                  {f.count != null ? <span className="sp-chip__count">{f.count}</span> : null}
                </button>
              ))}
            </div>
          ) : null}
          <div className="sp-pageheader__spacer" />
          {sort ? (
            <div className="sp-pageheader__sort">
              <Select
                label="Sort by"
                size="sm"
                value={sort.value}
                onValueChange={(v) => sort.onChange(v, sort.direction)}
                options={sort.options}
              />
              <IconButton
                icon="sort"
                size="sm"
                label={
                  sort.direction === 'asc'
                    ? 'Ascending. Switch to descending'
                    : 'Descending. Switch to ascending'
                }
                disabledReason={sort.directionDisabledReason}
                onClick={() => sort.onChange(sort.value, sort.direction === 'asc' ? 'desc' : 'asc')}
              />
            </div>
          ) : null}
          {view ? (
            <Segmented
              label="View"
              size="sm"
              value={view.value}
              onValueChange={view.onChange}
              options={[
                { value: 'list', label: 'List', icon: 'list', iconOnly: true },
                { value: 'grid', label: 'Grid', icon: 'grid', iconOnly: true },
              ]}
            />
          ) : null}
        </div>
      ) : null}
    </header>
  );
}
