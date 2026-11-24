import type { ComponentType, SVGProps } from 'react';
import { ICON_BODIES, ICON_STROKE } from './generated';
import type { IconName } from './generated';

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  name: IconName;
  /** Rendered size in CSS px. Icons are drawn on a 24 grid and scale uniformly. */
  size?: number;
  /** Accessible label. Omit for decorative icons (the usual case: the button carries the name). */
  title?: string;
}

/** Keep the rendered stroke at 1.5 px or more when the icon is drawn small. */
export function strokeFor(size: number): number {
  return size >= 24 ? ICON_STROKE : Math.round(((1.5 * 24) / size) * 100) / 100;
}

export function Icon({ name, size = 20, title, className, ...rest }: IconProps) {
  const labelled = Boolean(title);
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeFor(size)}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className ? `sp-icon ${className}` : 'sp-icon'}
      role={labelled ? 'img' : undefined}
      aria-label={title}
      aria-hidden={labelled ? undefined : true}
      focusable="false"
      data-icon={name}
      {...rest}
      dangerouslySetInnerHTML={{ __html: ICON_BODIES[name] }}
    />
  );
}

export type IconComponent = ComponentType<Omit<IconProps, 'name'>>;

export function makeIcon(name: IconName): IconComponent {
  const Named = (props: Omit<IconProps, 'name'>) => <Icon name={name} {...props} />;
  Named.displayName = `Icon(${name})`;
  return Named;
}
