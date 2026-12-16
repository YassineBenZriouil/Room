// Asking for the microphone, and turning the browser's errors into something the app can explain.

import type { Processing } from './settings';

export type MicProblem = 'denied' | 'missing' | 'busy' | 'unsupported' | 'lost' | 'other';

export function micProblem(error: unknown): MicProblem {
  const name = typeof error === 'object' && error !== null && 'name' in error ? error.name : null;
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'denied';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'missing';
    case 'NotReadableError':
    case 'AbortError':
      return 'busy';
    case 'NotSupportedError':
      return 'unsupported';
    default:
      return 'other';
  }
}

export interface MicWish {
  /** Null for the browser's own choice. */
  deviceId: string | null;
  processing: Processing;
  /** Use any other microphone when this one is not there. */
  orAnother: boolean;
}

/** Call this straight from a click: some browsers refuse to ask for permission otherwise. */
export async function openMicrophone({ deviceId, processing, orAnother }: MicWish): Promise<MediaStream> {
  // Missing on plain HTTP addresses and in some in-app browsers.
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new DOMException('No microphone support', 'NotSupportedError');
  }
  if (deviceId === null) return navigator.mediaDevices.getUserMedia({ audio: { ...processing } });
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { ...processing, deviceId: { exact: deviceId } } });
  } catch (error) {
    if (!orAnother || micProblem(error) !== 'missing') throw error;
    return navigator.mediaDevices.getUserMedia({ audio: { ...processing } });
  }
}

/** True when the microphone can be opened without the browser asking, for example after a refresh. */
export async function isMicrophoneAllowed(): Promise<boolean> {
  try {
    return (await navigator.permissions.query({ name: 'microphone' })).state === 'granted';
  } catch {
    return false;
  }
}

export const stopStream = (stream: MediaStream): void => {
  for (const track of stream.getTracks()) track.stop();
};
