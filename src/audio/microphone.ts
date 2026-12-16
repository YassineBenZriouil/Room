// Asking for the microphone, and turning the browser's errors into something the app can explain.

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

/** Call this straight from a click: some browsers refuse to ask for permission otherwise. */
export function openMicrophone(): Promise<MediaStream> {
  // Missing on plain HTTP addresses and in some in-app browsers.
  if (!navigator.mediaDevices?.getUserMedia) {
    return Promise.reject(new DOMException('No microphone support', 'NotSupportedError'));
  }
  return navigator.mediaDevices.getUserMedia({ audio: true });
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
