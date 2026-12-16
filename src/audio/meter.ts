// Listens to the level of each stream on this device and reports who is speaking. It never plays
// anything and never sends anything.
import { createSpeakingDetector, rms } from './speaking';

const READ_MS = 100;

export interface Meter {
  add: (key: string, stream: MediaStream) => void;
  remove: (key: string) => void;
  isSpeaking: (key: string) => boolean;
  /** The loudness right now, 0 to 1. */
  level: (key: string) => number;
  /** Browsers may hold audio processing back until the person has clicked something. */
  resume: () => void;
  stop: () => void;
}

interface Entry {
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  detect: (level: number, now: number) => boolean;
  speaking: boolean;
  level: number;
}

export function createMeter(onChange: () => void): Meter {
  const entries = new Map<string, Entry>();
  let context: AudioContext | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;

  const read = () => {
    let changed = false;
    for (const entry of entries.values()) {
      const samples = new Float32Array(entry.analyser.fftSize);
      entry.analyser.getFloatTimeDomainData(samples);
      entry.level = rms(samples);
      const speaking = entry.detect(entry.level, Date.now());
      changed ||= speaking !== entry.speaking;
      entry.speaking = speaking;
    }
    if (changed) onChange();
  };

  const resume = () => {
    if (context && context.state !== 'running') context.resume().catch(() => {});
  };

  const remove = (key: string) => {
    const entry = entries.get(key);
    if (!entry) return;
    entry.source.disconnect();
    entries.delete(key);
    if (entries.size > 0) return;
    clearInterval(timer);
    timer = undefined;
  };

  return {
    add: (key, stream) => {
      remove(key);
      if (typeof AudioContext === 'undefined' || stream.getAudioTracks().length === 0) return;
      // The speaking indicator is a help, not the call: without it, people still hear each other.
      try {
        context ??= new AudioContext();
        const source = context.createMediaStreamSource(stream);
        const analyser = context.createAnalyser();
        source.connect(analyser);
        entries.set(key, { source, analyser, detect: createSpeakingDetector(), speaking: false, level: 0 });
        timer ??= setInterval(read, READ_MS);
        resume();
      } catch (error) {
        console.error(error);
      }
    },
    remove,
    isSpeaking: (key) => entries.get(key)?.speaking ?? false,
    level: (key) => entries.get(key)?.level ?? 0,
    resume,
    stop: () => {
      for (const key of [...entries.keys()]) remove(key);
      context?.close().catch(() => {});
      context = null;
    },
  };
}
