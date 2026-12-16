// Plays what other people send: one audio element per stream, so each can later have its own
// volume and speaker.

export interface Playback {
  play: (key: string, stream: MediaStream) => void;
  remove: (key: string) => void;
  /** The browser refused to start the sound without a click. */
  isBlocked: () => boolean;
  /** Try again, from a click or once the microphone is on. */
  retry: () => void;
  stop: () => void;
}

export function createPlayback(onChange: () => void): Playback {
  const elements = new Map<string, HTMLAudioElement>();
  const blocked = new Set<string>();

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
    play: (key, stream) => {
      remove(key);
      const element = new Audio();
      element.srcObject = stream;
      elements.set(key, element);
      start(key, element);
    },
    remove,
    isBlocked: () => blocked.size > 0,
    retry: () => {
      for (const key of [...blocked]) {
        const element = elements.get(key);
        if (element) start(key, element);
      }
    },
    stop: () => {
      for (const key of [...elements.keys()]) remove(key);
    },
  };
}
