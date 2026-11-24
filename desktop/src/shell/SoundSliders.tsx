import { Slider } from '../ui';
import { prefsStore, usePrefs } from './prefs';
import { playInteraction } from './sound';

/** The two volume sliders, the same in Settings and in the title bar's sound popover. Locked while sound is muted. */
export function SoundSliders() {
  const muted = usePrefs((p) => p.soundMuted);
  const amb = usePrefs((p) => p.ambienceVolume);
  const inter = usePrefs((p) => p.interactionVolume);
  return (
    <>
      <Slider
        label="Ambience"
        value={Math.round(amb * 100)}
        onValueChange={(v) => prefsStore.set({ ambienceVolume: v / 100 })}
        formatValue={(v) => `${v}%`}
        disabled={muted}
      />
      <Slider
        label="Interaction sounds"
        value={Math.round(inter * 100)}
        onValueChange={(v) => prefsStore.set({ interactionVolume: v / 100 })}
        // Let go of the slider and hear what it now sounds like.
        onValueCommit={() => playInteraction()}
        formatValue={(v) => `${v}%`}
        disabled={muted}
      />
    </>
  );
}
