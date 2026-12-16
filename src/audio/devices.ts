// The microphones and speakers of this computer, and what this browser lets a page do with them.
import { PROCESSING, type ProcessingKey } from './settings';

export interface Device {
  id: string;
  label: string;
}

export interface Devices {
  microphones: readonly Device[];
  speakers: readonly Device[];
}

/** The id for "whatever the system uses". Chromium lists it as a device; other browsers do not. */
export const SYSTEM_DEFAULT = 'default';

export const NO_DEVICES: Devices = { microphones: [], speakers: [] };

/** Browsers hide ids and names until the microphone is allowed, so unnamed devices are left out. */
export async function listDevices(): Promise<Devices> {
  try {
    const all = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.deviceId && device.label);
    const pick = (kind: MediaDeviceKind) =>
      all.filter((device) => device.kind === kind).map(({ deviceId, label }) => ({ id: deviceId, label }));
    const speakers = canChooseSpeaker() ? pick('audiooutput') : [];
    const hasDefault = speakers.some(({ id }) => id === SYSTEM_DEFAULT);
    return {
      microphones: pick('audioinput'),
      speakers:
        speakers.length === 0 || hasDefault ? speakers : [{ id: SYSTEM_DEFAULT, label: 'System default' }, ...speakers],
    };
  } catch {
    return NO_DEVICES;
  }
}

/** An empty list means the browser is hiding the devices, not that this one is gone. */
export const isGone = (id: string | null | undefined, devices: readonly Device[]): boolean =>
  Boolean(id) && devices.length > 0 && !devices.some((device) => device.id === id);

export const canChooseSpeaker = (): boolean => 'setSinkId' in HTMLMediaElement.prototype;

/** iPhones and iPads ignore the volume of a page's audio: there it always reads as 1. */
export const canSetVolume = (): boolean => {
  const element = new Audio();
  element.volume = 0.5;
  return element.volume === 0.5;
};

export const supportedProcessing = (): readonly ProcessingKey[] => {
  const supported = navigator.mediaDevices?.getSupportedConstraints?.() ?? {};
  return PROCESSING.filter((key) => supported[key]);
};
