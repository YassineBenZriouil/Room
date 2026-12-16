// Stand-ins for browser media that jsdom does not have. For tests only.
import { vi } from 'vitest';

export interface FakeTrack extends EventTarget {
  enabled: boolean;
  readyState: 'live' | 'ended';
  muted: boolean;
  label: string;
  getSettings: () => MediaTrackSettings;
  stop: () => void;
}

export function fakeStream(label = '', settings: MediaTrackSettings = {}) {
  const track: FakeTrack = Object.assign(new EventTarget(), {
    enabled: true,
    readyState: 'live' as const,
    muted: false,
    label,
    getSettings: () => settings,
    stop: () => {
      track.readyState = 'ended';
    },
  });
  let tracks: unknown[] = [track];
  const stream = {
    getTracks: () => tracks,
    getAudioTracks: () => tracks,
    addTrack: (added: unknown) => {
      tracks = [...tracks, added];
    },
    removeTrack: (removed: unknown) => {
      tracks = tracks.filter((each) => each !== removed);
    },
  } as unknown as MediaStream;
  return { stream, track };
}

/** Installs a microphone that answers with `open`, and a permission state. */
export function installMicrophone(open: () => Promise<MediaStream>, permission: PermissionState = 'prompt') {
  const getUserMedia = vi.fn<(constraints: MediaStreamConstraints) => Promise<MediaStream>>(open);
  vi.stubGlobal('navigator', Object.create(navigator, {
    onLine: { value: true },
    mediaDevices: { value: { getUserMedia } },
    permissions: { value: { query: () => Promise.resolve({ state: permission }) } },
  }));
  return getUserMedia;
}

/** Several microphones and speakers that can be plugged in and out. Permission is given. */
export function installDevices(names: { microphones: string[]; speakers?: string[] }) {
  const plugged = { microphones: [...names.microphones], speakers: names.speakers ?? [] };
  const opened: FakeTrack[] = [];
  /** Named microphones that exist but cannot start. */
  const broken = new Set<string>();
  const getUserMedia = vi.fn(async ({ audio }: { audio: MediaTrackConstraints }) => {
    const wanted = (audio.deviceId as ConstrainDOMStringParameters | undefined)?.exact as string | undefined;
    const id = wanted ?? plugged.microphones[0];
    if (id === undefined) throw new DOMException('', 'NotFoundError');
    if (!plugged.microphones.includes(id)) throw new DOMException('', 'OverconstrainedError');
    if (broken.has(id)) throw new DOMException('', 'NotReadableError');
    const read = (value: unknown) => (typeof value === 'object' && value && 'exact' in value ? value.exact : value) !== false;
    const { stream, track } = fakeStream(`Label of ${id}`, {
      deviceId: id,
      echoCancellation: read(audio.echoCancellation),
      noiseSuppression: read(audio.noiseSuppression),
      autoGainControl: read(audio.autoGainControl),
    });
    opened.push(track);
    return stream;
  });
  const mediaDevices = Object.assign(new EventTarget(), {
    getUserMedia,
    getSupportedConstraints: () => ({ echoCancellation: true, noiseSuppression: true, autoGainControl: true }),
    enumerateDevices: async () => [
      ...plugged.microphones.map((id) => ({ kind: 'audioinput', deviceId: id, label: `Label of ${id}` })),
      ...plugged.speakers.map((id) => ({ kind: 'audiooutput', deviceId: id, label: `Label of ${id}` })),
    ],
  });
  vi.stubGlobal('navigator', Object.create(navigator, {
    onLine: { value: true },
    mediaDevices: { value: mediaDevices },
    permissions: { value: { query: () => Promise.resolve({ state: 'granted' }) } },
  }));
  return {
    opened,
    broken,
    getUserMedia,
    unplug: (id: string) => {
      plugged.microphones = plugged.microphones.filter((each) => each !== id);
      plugged.speakers = plugged.speakers.filter((each) => each !== id);
      for (const track of opened) {
        if (track.getSettings().deviceId !== id || track.readyState === 'ended') continue;
        track.readyState = 'ended';
        track.dispatchEvent(new Event('ended'));
      }
      mediaDevices.dispatchEvent(new Event('devicechange'));
    },
  };
}

/** Installs audio processing whose level for each stream is read from `levels`. */
export function installAudioContext(levels: Map<MediaStream, number>) {
  const close = vi.fn(() => Promise.resolve());
  class FakeAudioContext {
    state = 'running';
    close = close;
    createMediaStreamSource(stream: MediaStream) {
      return {
        stream,
        connect: (analyser: { stream?: MediaStream }) => {
          analyser.stream = stream;
        },
        disconnect: () => {},
      };
    }
    createAnalyser() {
      return {
        fftSize: 8,
        stream: undefined as MediaStream | undefined,
        getFloatTimeDomainData(samples: Float32Array) {
          samples.fill((this.stream && levels.get(this.stream)) ?? 0);
        },
      };
    }
  }
  vi.stubGlobal('AudioContext', FakeAudioContext);
  return { close };
}
