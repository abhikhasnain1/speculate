import './settings.css';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Icon, cx } from '../../ui';
import { replaceRoute, useRoute } from '../../app/router';
import type { IconName } from '../../ui';
import { ScreenFrame } from '../../shell';
import { About, Appearance, Data, Models, Shortcuts, Sound, Tags } from './sections';

export interface SectionDef {
  id: string;
  label: string;
  icon: IconName;
  render: () => ReactNode;
}

export const SECTIONS: readonly SectionDef[] = [
  { id: 'appearance', label: 'Appearance', icon: 'palette', render: () => <Appearance /> },
  { id: 'sound', label: 'Sound', icon: 'eye', render: () => <Sound /> },
  { id: 'models', label: 'Models', icon: 'sparkles', render: () => <Models /> },
  { id: 'data', label: 'Data', icon: 'databases', render: () => <Data /> },
  { id: 'tags', label: 'Tags', icon: 'tag', render: () => <Tags /> },
  { id: 'shortcuts', label: 'Shortcuts', icon: 'command', render: () => <Shortcuts /> },
  { id: 'about', label: 'About', icon: 'info', render: () => <About /> },
];

export function SettingsScreen() {
  const route = useRoute();
  // The section lives in the address (`#/settings?section=data`) so it can be linked to and the palette can jump to it.
  const urlSection = route.query.get('section');
  const known = (id: string | null) => SECTIONS.some((s) => s.id === id);
  const [active, setActive] = useState(known(urlSection) ? urlSection! : 'appearance');
  useEffect(() => {
    if (known(urlSection)) setActive(urlSection!);
  }, [urlSection]);
  const pick = (id: string) => {
    setActive(id);
    replaceRoute(`/settings?section=${id}`);
  };
  const section = SECTIONS.find((s) => s.id === active) ?? SECTIONS[0]!;
  return (
    <ScreenFrame header={{ title: 'Settings', subtitle: 'Appearance, sound, models and data.' }}>
      <section data-testid="screen-settings" aria-label="Settings" className="sp-settings">
        <nav className="sp-settings__nav" aria-label="Settings sections">
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              type="button"
              className={cx('sp-settings__navitem', s.id === active && 'is-active')}
              aria-current={s.id === active ? 'true' : undefined}
              onClick={() => pick(s.id)}
            >
              <Icon name={s.icon} size={18} />
              {s.label}
            </button>
          ))}
        </nav>
        <div className="sp-settings__panel" role="region" aria-labelledby="settings-h">
          <h2 id="settings-h" className="t-title">
            {section.label}
          </h2>
          {section.render()}
        </div>
      </section>
    </ScreenFrame>
  );
}
