import { useState } from 'react';
import type { MouseEvent } from 'react';
import { AnchoredPopover, Button, IconButton } from '../ui';
import type { IconName, ThemePreference } from '../ui';
import { nextTheme, prefsStore, usePrefs } from './prefs';
import { SoundSliders } from './SoundSliders';

const THEMES: Record<ThemePreference, { label: string; icon: IconName }> = {
  light: { label: 'Light', icon: 'sun' },
  night: { label: 'Night', icon: 'moon' },
  system: { label: 'System', icon: 'monitor' },
};

/** The theme button: one click steps Light, Night, System. Its icon and tooltip name the current setting and the next. */
export function ThemeButton() {
  const theme = usePrefs((p) => p.theme);
  const current = THEMES[theme] ?? THEMES.system;
  const next = THEMES[nextTheme(theme)];
  return (
    <IconButton
      icon={current.icon}
      label={`Theme: ${current.label}. Click for ${next.label}`}
      size="md"
      className="sp-titlebar__tool"
      data-testid="titlebar-theme"
      onClick={() => prefsStore.set({ theme: nextTheme(theme) })}
    />
  );
}

/**
 * The sound button: one click mutes or unmutes. Right-click, or the small arrow beside it, opens the volumes. Both
 * buttons sit under one popover anchor, so the panel hangs from the pair.
 */
export function SoundButton() {
  const muted = usePrefs((p) => p.soundMuted);
  const [open, setOpen] = useState(false);
  return (
    <AnchoredPopover
      open={open}
      onOpenChange={setOpen}
      label="Sound"
      className="sp-titlebar__sound-panel"
      anchor={
        <span className="sp-titlebar__sound">
          <IconButton
            icon={muted ? 'volume-off' : 'volume'}
            label={muted ? 'Sound is off. Turn it on' : 'Sound is on. Turn it off'}
            pressed={!muted}
            size="md"
            className="sp-titlebar__tool"
            data-testid="titlebar-sound"
            onClick={() => prefsStore.set({ soundMuted: !muted })}
            onContextMenu={(e: MouseEvent) => {
              e.preventDefault();
              setOpen(true);
            }}
          />
          <IconButton
            icon="chevron-down"
            label="Sound volumes"
            size="sm"
            className="sp-titlebar__tool sp-titlebar__tool--chevron"
            data-testid="titlebar-sound-more"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          />
        </span>
      }
    >
      <div className="sp-titlebar__sound-body" data-testid="titlebar-sound-panel">
        <SoundSliders />
        <div className="sp-titlebar__sound-foot">
          <span className="t-meta">{muted ? 'Sound is off' : 'Sound is on'}</span>
          <Button size="sm" onClick={() => prefsStore.set({ soundMuted: !muted })}>
            {muted ? 'Unmute' : 'Mute'}
          </Button>
        </div>
      </div>
    </AnchoredPopover>
  );
}
