import { readSound, type SoundSettings } from '../audio/settings';
import type { Mic } from '../net/types';
import { cleanName } from '../room/name';

const NAME_KEY = 'room.name';
const INSIDE_KEY = 'room.inside';
const MIC_KEY = 'room.mic';
const SOUND_KEY = 'room.sound';

// Storage can be switched off in a browser. The app then works, but forgets.
function attempt<T>(action: () => T, fallback: T): T {
  try {
    return action();
  } catch {
    return fallback;
  }
}

export const loadName = (): string => attempt(() => cleanName(localStorage.getItem(NAME_KEY) ?? ''), null) ?? '';
export const saveName = (name: string): void => attempt(() => localStorage.setItem(NAME_KEY, name), undefined);

/** The room this tab is in, so that a refresh goes straight back. */
export const loadInside = (): string | null => attempt(() => sessionStorage.getItem(INSIDE_KEY), null);
export const saveInside = (code: string | null): void =>
  attempt(() => {
    if (code === null) sessionStorage.removeItem(INSIDE_KEY);
    else sessionStorage.setItem(INSIDE_KEY, code);
  }, undefined);

/** The microphone choice in this tab, so that a refresh keeps it. A muted person stays muted. */
export const loadMic = (): Mic => {
  const saved = attempt(() => sessionStorage.getItem(MIC_KEY), null);
  return saved === 'on' || saved === 'muted' ? saved : 'off';
};
export const saveMic = (mic: Mic): void => attempt(() => sessionStorage.setItem(MIC_KEY, mic), undefined);

export const loadSound = (): SoundSettings =>
  readSound(attempt((): unknown => JSON.parse(localStorage.getItem(SOUND_KEY) ?? 'null'), null));
export const saveSound = (sound: SoundSettings): void =>
  attempt(() => localStorage.setItem(SOUND_KEY, JSON.stringify(sound)), undefined);
