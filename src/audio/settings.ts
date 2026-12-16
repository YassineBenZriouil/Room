// Sound choices kept on this device. Pure: src/app/storage.ts does the saving.

export const PROCESSING = ['echoCancellation', 'noiseSuppression', 'autoGainControl'] as const;
export type ProcessingKey = (typeof PROCESSING)[number];
export type Processing = Readonly<Record<ProcessingKey, boolean>>;

export interface SoundSettings {
  /** Device ids. Null means the browser's own choice. */
  microphone: string | null;
  speaker: string | null;
  processing: Processing;
  /** Person id to volume, 0 to 1. People at full volume are not listed. */
  volumes: Readonly<Record<string, number>>;
}

export const DEFAULT_SOUND: SoundSettings = {
  microphone: null,
  speaker: null,
  processing: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  volumes: {},
};

const MAX_VOLUMES = 50;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isVolume = (value: unknown): value is number => typeof value === 'number' && value >= 0 && value <= 1;
const readId = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null);

/** Reads saved settings. Anything missing or damaged falls back to its default. */
export function readSound(value: unknown): SoundSettings {
  if (!isRecord(value)) return DEFAULT_SOUND;
  const processing = isRecord(value.processing) ? value.processing : {};
  const volumes = isRecord(value.volumes) ? value.volumes : {};
  return {
    microphone: readId(value.microphone),
    speaker: readId(value.speaker),
    processing: {
      echoCancellation: processing.echoCancellation !== false,
      noiseSuppression: processing.noiseSuppression !== false,
      autoGainControl: processing.autoGainControl !== false,
    },
    volumes: Object.fromEntries(
      Object.entries(volumes)
        .filter((entry): entry is [string, number] => isVolume(entry[1]))
        .slice(-MAX_VOLUMES),
    ),
  };
}

export const volumeOf = (sound: SoundSettings, personId: string): number => sound.volumes[personId] ?? 1;

/** The person changed last is kept longest, so the list cannot grow for ever. */
export function withVolume(sound: SoundSettings, personId: string, volume: number): SoundSettings {
  const others = Object.entries(sound.volumes).filter(([id]) => id !== personId);
  const safe = Math.min(1, Math.max(0, volume));
  const entries = safe === 1 ? others : [...others, [personId, safe] as const];
  return { ...sound, volumes: Object.fromEntries(entries.slice(-MAX_VOLUMES)) };
}
