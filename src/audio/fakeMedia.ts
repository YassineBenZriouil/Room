// Stand-ins for browser media that jsdom does not have. For tests only.
import { vi } from 'vitest';

export interface FakeTrack extends EventTarget {
  enabled: boolean;
  readyState: 'live' | 'ended';
  stop: () => void;
}

export function fakeStream() {
  const track: FakeTrack = Object.assign(new EventTarget(), {
    enabled: true,
    readyState: 'live' as const,
    stop: () => {
      track.readyState = 'ended';
    },
  });
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream;
  return { stream, track };
}

/** Installs a microphone that answers with `open`, and a permission state. */
export function installMicrophone(open: () => Promise<MediaStream>, permission: PermissionState = 'prompt') {
  const getUserMedia = vi.fn(open);
  vi.stubGlobal('navigator', Object.create(navigator, {
    mediaDevices: { value: { getUserMedia } },
    permissions: { value: { query: () => Promise.resolve({ state: permission }) } },
  }));
  return getUserMedia;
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
