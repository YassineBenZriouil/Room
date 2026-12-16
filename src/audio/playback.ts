// Plays what other people send: one audio element per stream, so each has its own volume.
import { canChooseSpeaker, SYSTEM_DEFAULT } from './devices';

export interface Playback {
  play: (key: string, stream: MediaStream, volume: number) => void;
  setVolume: (key: string, volume: number) => void;
  /** For everyone, also people who join later. Rejects if the browser refuses it. */
  setSpeaker: (id: string) => Promise<void>;
  remove: (key: string) => void;
  /** The browser refused to start the sound without a click. */
  isBlocked: () => boolean;
  /** Try again, from a click or once the microphone is on. */
  retry: () => void;
  /** Starts again whatever the system has stopped, for example during a phone call. */
  wake: () => void;
  stop: () => void;
}

export function createPlayback(onChange: () => void): Playback {
  const elements = new Map<string, HTMLAudioElement>();
  const blocked = new Set<string>();
  let speaker = SYSTEM_DEFAULT;

  const route = async (element: HTMLAudioElement) => {
    const sinkId = speaker === SYSTEM_DEFAULT ? '' : speaker;
    if (canChooseSpeaker() && element.sinkId !== sinkId) await element.setSinkId(sinkId);
  };

  const start = (key: string, element: HTMLAudioElement) => {
    element.play().then(
      () => {
        if (elements.get(key) === element && blocked.delete(key)) onChange();
      },
      (error: unknown) => {
        // Anything else means this element was stopped or given a new stream.
        if (!(error instanceof DOMException) || error.name !== 'NotAllowedError') return;
        if (elements.get(key) !== element || blocked.has(key)) return;
        blocked.add(key);
        onChange();
      },
    );
  };

  const remove = (key: string) => {
    const element = elements.get(key);
    if (!element) return;
    elements.delete(key);
    blocked.delete(key);
    element.pause();
    element.srcObject = null;
  };

  return {
    play: (key, stream, volume) => {
      remove(key);
      const element = new Audio();
      element.srcObject = stream;
      element.volume = volume;
      // A refused speaker leaves the system default, which is better than no sound.
      route(element).catch(() => {});
      elements.set(key, element);
      start(key, element);
    },
    setVolume: (key, volume) => {
      const element = elements.get(key);
      if (element) element.volume = volume;
    },
    setSpeaker: async (id) => {
      speaker = id;
      await Promise.all([...elements.values()].map(route));
    },
    remove,
    isBlocked: () => blocked.size > 0,
    retry: () => {
      for (const key of [...blocked]) {
        const element = elements.get(key);
        if (element) start(key, element);
      }
    },
    wake: () => {
      for (const [key, element] of elements) if (element.paused) start(key, element);
    },
    stop: () => {
      for (const key of [...elements.keys()]) remove(key);
    },
  };
}
