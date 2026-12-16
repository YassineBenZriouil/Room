import { readSound, type SoundSettings } from '../audio/settings';
import type { Mic } from '../net/types';
import { cleanName } from '../room/name';

const NAME_KEY = 'room.name';
const INSIDE_KEY = 'room.inside';
const MIC_KEY = 'room.mic';
const SOUND_KEY = 'room.sound';
/** Written for a moment, because a change is how other tabs hear about it. */
export const FORGET_KEY = 'room.forget';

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

// Everything Room saves has this start, also what src/net and src/table save.
const PREFIX = 'room.';
const clear = (storage: Storage) => {
  for (const key of Object.keys(storage)) if (key.startsWith(PREFIX)) storage.removeItem(key);
};

/** What belongs to this tab: the room it is in, the microphone choice and the game. */
export const forgetTab = (): void => attempt(() => clear(sessionStorage), undefined);

/**
 * The name, the sound settings, the identity in every room and the theme. The copy of the app's
 * files (worker/sw.ts) stays: it is the same for everyone and the next visit would make it again.
 */
export const forgetDevice = (): void =>
  attempt(() => {
    localStorage.setItem(FORGET_KEY, String(Date.now()));
    clear(localStorage);
    localStorage.removeItem('theme');
    // Where Trystero kept one identity per device, before phase 9.
    indexedDB.deleteDatabase('trystero_identity_v1');
  }, undefined);
