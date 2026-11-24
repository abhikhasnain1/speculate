import ambientUrl from '../../assets/sounds/ambient.wav';
import interactUrl from '../../assets/sounds/interact.wav';
import { prefsStore } from './prefs';

// Parity with the Godot app: a looping ambience and a short interaction sound, both off until the user unmutes.
let ambient: HTMLAudioElement | null = null;
let interact: HTMLAudioElement | null = null;

function make(src: string): HTMLAudioElement | null {
  try {
    if (typeof Audio === 'undefined') return null;
    const a = new Audio(src);
    a.preload = 'none';
    return a;
  } catch {
    return null;
  }
}

function safePlay(a: HTMLAudioElement): void {
  try {
    // play() can reject (autoplay policy) and is a stub in jsdom
    void (a.play() as Promise<void> | undefined)?.catch(() => undefined);
  } catch {
    /* no audio device */
  }
}

function sync(): void {
  const { soundMuted, ambienceVolume } = prefsStore.get();
  if (soundMuted) {
    ambient?.pause();
    return;
  }
  ambient ??= make(ambientUrl);
  if (!ambient) return;
  ambient.loop = true;
  ambient.volume = Math.min(1, Math.max(0, ambienceVolume));
  // Playback can be refused until the first user gesture; the next preference change retries.
  safePlay(ambient);
}

export function playInteraction(): void {
  const { soundMuted, interactionVolume } = prefsStore.get();
  if (soundMuted) return;
  interact ??= make(interactUrl);
  if (!interact) return;
  interact.volume = Math.min(1, Math.max(0, interactionVolume));
  interact.currentTime = 0;
  safePlay(interact);
}

/** Follow the sound preferences. Returns a cleanup. */
export function bindSound(): () => void {
  let muted = prefsStore.get().soundMuted;
  let vol = prefsStore.get().ambienceVolume;
  sync();
  const unsub = prefsStore.subscribe(() => {
    const s = prefsStore.get();
    if (s.soundMuted !== muted || s.ambienceVolume !== vol) {
      muted = s.soundMuted;
      vol = s.ambienceVolume;
      sync();
    }
  });
  const retry = () => {
    if (!prefsStore.get().soundMuted && ambient?.paused) sync();
  };
  window.addEventListener('pointerdown', retry);
  return () => {
    unsub();
    window.removeEventListener('pointerdown', retry);
    ambient?.pause();
  };
}
