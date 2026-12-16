// The audio side of one stay in a room: my microphone, what I hear, and who is speaking. Like the
// session, it lives outside React and is finished after stop().
import type { Mic, RoomSession } from '../net/types';
import {
  canSetVolume,
  isGone,
  listDevices,
  NO_DEVICES,
  supportedProcessing,
  SYSTEM_DEFAULT,
  type Device,
} from './devices';
import { createMeter } from './meter';
import { isMicrophoneAllowed, micProblem, openMicrophone, stopStream, type MicProblem } from './microphone';
import { createPlayback } from './playback';
import { volumeOf, withVolume, type Processing, type ProcessingKey, type SoundSettings } from './settings';

const SELF = 'self';
/** When a device goes away, the system may need a moment to settle on another one. */
const SECOND_TRY_MS = 1_000;
const HELD_AFTER_MS = 1_000;

/** Something about the devices the person should know. The call itself goes on. */
export type Notice =
  /** Without `from`, the saved device was not there at the start. */
  | { kind: 'micMoved'; from: string | null; to: string }
  | { kind: 'micRefused'; name: string }
  | { kind: 'processingRefused'; key: ProcessingKey }
  | { kind: 'speakerMoved'; from: string | null }
  | { kind: 'speakerRefused'; name: string };

export interface SoundSnapshot {
  /** Empty until the browser gives their names, which needs the microphone permission. */
  microphones: readonly Device[];
  speakers: readonly Device[];
  /** In use, or used next. */
  microphone: string | null;
  speaker: string;
  /** What the open microphone really does, otherwise what was chosen. */
  processing: Processing;
  supported: readonly ProcessingKey[];
  canSetVolume: boolean;
  volumes: Readonly<Record<string, number>>;
}

export interface CallSnapshot {
  mic: Mic;
  /** The browser is asking the person for permission. */
  asking: boolean;
  problem: MicProblem | null;
  /** The microphone is on, but the system gives no sound, for example during a phone call. */
  held: boolean;
  selfSpeaking: boolean;
  /** Person ids, not tabs. */
  speaking: readonly string[];
  /** The browser is waiting for a click before it plays anything. */
  soundBlocked: boolean;
  sound: SoundSnapshot;
  notices: readonly Notice[];
}

export interface Call {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => CallSnapshot;
  /** Call it from a click, because the browser may ask for permission. */
  turnOnMic: () => void;
  toggleMute: () => void;
  /** Opens the same microphone again, for when the system does not give it back. From a click. */
  reopenMic: () => void;
  hear: () => void;
  chooseMicrophone: (id: string) => void;
  chooseSpeaker: (id: string) => void;
  setProcessing: (key: ProcessingKey, on: boolean) => void;
  setVolume: (personId: string, volume: number) => void;
  dismissNotices: () => void;
  /** How loud I am right now, 0 to 1. Not in the snapshot, because it changes all the time. */
  getLevel: () => number;
  /** What the person chose, even if the microphone could not be opened. */
  getChoice: () => Mic;
  stop: () => void;
}

export interface CallOptions {
  choice: Mic;
  /** False after a refresh: then the microphone opens only if the browser will not ask. */
  mayAsk: boolean;
  onChoice: (choice: Mic) => void;
  sound: SoundSettings;
  onSound: (sound: SoundSettings) => void;
}

export type StartCall = (session: RoomSession, options: CallOptions) => Call;

export const startCall: StartCall = (
  session,
  { choice: firstChoice, mayAsk, onChoice, sound: savedSound, onSound },
) => {
  const listeners = new Set<() => void>();
  const heard = new Map<string, MediaStream>();
  let choice = firstChoice;
  let mic: Mic = 'off';
  let asking = false;
  let problem: MicProblem | null = null;
  let stream: MediaStream | null = null;
  let stopped = false;

  let settings = savedSound;
  let devices = NO_DEVICES;
  let speaker = settings.speaker ?? SYSTEM_DEFAULT;
  let micNotice: Notice | null = null;
  let speakerNotice: Notice | null = null;
  const supported = supportedProcessing();
  const volumeWorks = canSetVolume();
  // The one change of microphone that may be going on, and what it is for.
  let moving = false;
  let again = false;
  let picked: string | null = null;
  let lost: string | null = null;
  let held = false;
  let heldTimer: ReturnType<typeof setTimeout> | undefined;
  // Phones refuse the microphone to a page that is not on the screen.
  let lostInBackground = false;

  const currentTrack = () => stream?.getAudioTracks()[0] ?? null;
  const deviceOf = (track: MediaStreamTrack | null) => track?.getSettings().deviceId ?? null;

  const readSoundState = (): SoundSnapshot => {
    const track = currentTrack();
    const real = track?.getSettings() ?? {};
    const isReal = (key: ProcessingKey) => {
      const value = real[key];
      // A change on its way already shows what was chosen, so the switch answers at once.
      return !moving && typeof value === 'boolean' ? value : settings.processing[key];
    };
    const saved = isGone(settings.microphone, devices.microphones) ? null : settings.microphone;
    return {
      ...devices,
      microphone: picked ?? deviceOf(track) ?? saved ?? devices.microphones[0]?.id ?? null,
      speaker,
      processing: {
        echoCancellation: isReal('echoCancellation'),
        noiseSuppression: isReal('noiseSuppression'),
        autoGainControl: isReal('autoGainControl'),
      },
      supported,
      canSetVolume: volumeWorks,
      volumes: settings.volumes,
    };
  };

  const read = (): CallSnapshot => ({
    mic,
    asking,
    problem,
    held: held && mic === 'on',
    selfSpeaking: mic === 'on' && !held && meter.isSpeaking(SELF),
    speaking: [
      ...new Set(
        session
          .getStreams()
          .filter(({ peerId }) => meter.isSpeaking(peerId))
          .map(({ personId }) => personId),
      ),
    ],
    soundBlocked: playback.isBlocked(),
    sound: readSoundState(),
    notices: [micNotice, speakerNotice].filter((notice) => notice !== null),
  });

  const refresh = () => {
    const next = read();
    if (JSON.stringify(next) === JSON.stringify(snapshot)) return;
    snapshot = next;
    for (const listener of [...listeners]) listener();
  };

  const meter = createMeter(refresh);
  const playback = createPlayback(refresh);
  let snapshot = read();

  const choose = (next: Mic) => {
    choice = next;
    onChoice(next);
  };

  const saveSettings = (next: SoundSettings) => {
    settings = next;
    onSound(next);
  };

  const setMic = (next: Mic) => {
    mic = next;
    const told = next === 'on' && held ? 'muted' : next;
    // Others hear "on" before the sound starts and "muted" after it stops, never the other way.
    if (next === 'on') session.setMic(told);
    for (const track of stream?.getAudioTracks() ?? []) track.enabled = next === 'on';
    session.setMic(told);
  };

  /** The system stops the microphone during a phone call, and on some phones in the background. */
  const followHold = () => {
    clearTimeout(heldTimer);
    const now = currentTrack()?.muted === true;
    const update = () => {
      if (stopped || held === now) return;
      held = now;
      if (stream) setMic(mic);
      refresh();
    };
    // Switching to a headset also stops it, but only for a moment.
    if (now) heldTimer = setTimeout(update, HELD_AFTER_MS);
    else update();
  };

  const closeMic = () => {
    if (!stream) return;
    meter.remove(SELF);
    session.setStream(null);
    stopStream(stream);
    stream = null;
    clearTimeout(heldTimer);
    held = false;
    picked = null;
    lost = null;
    micNotice = null;
  };

  /** Puts a newly opened microphone in the place of the current one. */
  const swap = (opened: MediaStream) => {
    const old = currentTrack();
    const next = opened.getAudioTracks()[0];
    if (!stream || !old || !next) return;
    // Muted before it is sent, as when it was first opened.
    next.enabled = mic === 'on';
    watch(next);
    stream.removeTrack(old);
    stream.addTrack(next);
    void session.replaceTrack(old, next);
    // At once, because muting no longer reaches the old one.
    old.stop();
    meter.add(SELF, stream);
    followHold();
  };

  /** Opens the picked microphone, or the same one again with other processing, or after a loss any
   * other one. One at a time; whatever is asked for meanwhile comes next. */
  const move = async () => {
    if (moving) {
      again = true;
      refresh();
      return;
    }
    moving = true;
    refresh();
    let mayRetry = true;
    do {
      again = false;
      const old = currentTrack();
      if (!old) break;
      const pickedNow = picked;
      const lostNow = lost;
      const { processing } = settings;
      try {
        // Never a surprise question from the browser, also not after the permission was taken away.
        if (lostNow !== null && !(await isMicrophoneAllowed())) throw new DOMException('', 'NotAllowedError');
        // Chromium quietly keeps the old processing while the same microphone is still open.
        if (pickedNow === null) old.stop();
        const opened = await openMicrophone({
          deviceId: pickedNow ?? (lostNow === null ? deviceOf(old) : null),
          processing,
          orAnother: false,
        });
        if (stopped || !stream || again) {
          stopStream(opened);
          continue;
        }
        swap(opened);
        const real = currentTrack()?.getSettings() ?? {};
        const refused = supported.find((key) => typeof real[key] === 'boolean' && real[key] !== processing[key]);
        micNotice = null;
        if (pickedNow !== null) saveSettings({ ...settings, microphone: pickedNow });
        else if (lostNow !== null) micNotice = { kind: 'micMoved', from: lostNow, to: currentTrack()?.label ?? '' };
        else if (refused) micNotice = { kind: 'processingRefused', key: refused };
        picked = null;
        lost = null;
      } catch (error) {
        if (stopped || !stream || again) continue;
        picked = null;
        if (lostNow !== null) {
          if (mayRetry && micProblem(error) !== 'denied') {
            mayRetry = false;
            await new Promise((resolve) => setTimeout(resolve, SECOND_TRY_MS));
            again = true;
            continue;
          }
          closeMic();
          setMic('off');
          problem = 'lost';
          lostInBackground = document.visibilityState === 'hidden';
        } else if (old.readyState === 'ended') {
          lost = old.label;
          again = true;
        } else {
          const wanted = devices.microphones.find(({ id }) => id === (pickedNow ?? deviceOf(old)));
          micNotice = { kind: 'micRefused', name: wanted?.label ?? old.label };
        }
      }
    } while (again);
    moving = false;
    refresh();
    void updateDevices();
  };

  const lose = (track: MediaStreamTrack) => {
    // A change that is already going on sees for itself that the old microphone has ended.
    if (stopped || currentTrack() !== track || moving) return;
    lost = track.label;
    void move();
  };

  // "ended" fires when the device goes away, not when we stop the track ourselves.
  const watch = (track: MediaStreamTrack) => {
    track.addEventListener('ended', () => lose(track));
    for (const event of ['mute', 'unmute']) {
      track.addEventListener(event, () => {
        if (currentTrack() !== track) return;
        followHold();
        if (!track.muted) wake();
      });
    }
  };

  /** After a phone call or the background, sound does not always start again by itself. */
  const wake = () => {
    meter.resume();
    playback.wake();
  };

  const onVisible = () => {
    if (document.visibilityState !== 'visible') return;
    wake();
    followHold();
    if (!lostInBackground || stream) return;
    lostInBackground = false;
    // Without a click the browser may not ask, so otherwise the button to turn it on stays.
    void isMicrophoneAllowed().then((allowed) => (allowed ? openMic() : undefined));
  };

  const updateDevices = async () => {
    const before = devices;
    const next = await listDevices();
    if (stopped) return;
    devices = next;
    const track = currentTrack();
    const inUse = deviceOf(track);
    // Some browsers report the loss only here. An id that was never listed proves nothing.
    const wasListed = before.microphones.some(({ id }) => id === inUse);
    if (track && wasListed && isGone(inUse, devices.microphones)) lose(track);
    if (isGone(speaker, devices.speakers)) {
      speakerNotice = {
        kind: 'speakerMoved',
        from: before.speakers.find(({ id }) => id === speaker)?.label ?? null,
      };
      speaker = SYSTEM_DEFAULT;
    }
    // A saved speaker can be refused until the browser shows the devices, so this asks again.
    playback.setSpeaker(speaker).catch(() => {});
    refresh();
  };

  const openMic = async () => {
    if (stopped || asking || stream) return;
    asking = true;
    problem = null;
    refresh();
    try {
      const wanted = settings.microphone;
      const opened = await openMicrophone({ deviceId: wanted, processing: settings.processing, orAnother: true });
      // The person may have left while the browser was still asking.
      if (stopped) {
        stopStream(opened);
        return;
      }
      stream = opened;
      const track = currentTrack();
      if (track) watch(track);
      const got = deviceOf(track);
      if (track && wanted !== null && got !== null && got !== wanted) {
        micNotice = { kind: 'micMoved', from: null, to: track.label };
      }
      // Muted before it is sent, so a muted person is never heard for a moment.
      setMic(choice === 'muted' ? 'muted' : 'on');
      session.setStream(opened);
      meter.add(SELF, opened);
      followHold();
      // An open microphone is often enough for the browser to allow sound.
      playback.retry();
      void updateDevices();
    } catch (error) {
      problem = micProblem(error);
    } finally {
      asking = false;
      refresh();
    }
  };

  const followStreams = () => {
    const streams = session.getStreams();
    const peerIds = new Set(streams.map(({ peerId }) => peerId));
    for (const peerId of [...heard.keys()]) {
      if (peerIds.has(peerId)) continue;
      heard.delete(peerId);
      playback.remove(peerId);
      meter.remove(peerId);
    }
    for (const { peerId, personId, stream: incoming } of streams) {
      if (heard.get(peerId) === incoming) continue;
      heard.set(peerId, incoming);
      // Chromium measures a remote stream only while an element plays it.
      playback.play(peerId, incoming, volumeOf(settings, personId));
      meter.add(peerId, incoming);
    }
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    unsubscribe();
    navigator.mediaDevices?.removeEventListener?.('devicechange', onDeviceChange);
    document.removeEventListener('visibilitychange', onVisible);
    document.removeEventListener('click', meter.resume);
    document.removeEventListener('keydown', meter.resume);
    closeMic();
    mic = 'off';
    playback.stop();
    meter.stop();
    refresh();
  };

  const followSession = () => {
    const { status, reason } = session.getSnapshot();
    // These never recover, so the recording light must go off. A lost relay may come back.
    if (status === 'left' || status === 'full' || reason === 'setup' || reason === 'insecure') {
      stop();
      return;
    }
    followStreams();
    refresh();
  };

  const onDeviceChange = () => void updateDevices();

  const unsubscribe = session.subscribe(followSession);
  document.addEventListener('visibilitychange', onVisible);
  document.addEventListener('click', meter.resume);
  document.addEventListener('keydown', meter.resume);
  navigator.mediaDevices?.addEventListener?.('devicechange', onDeviceChange);
  void playback.setSpeaker(speaker);
  followSession();
  onDeviceChange();

  if (choice !== 'off') {
    if (mayAsk) void openMic();
    else void isMicrophoneAllowed().then((allowed) => (allowed ? openMic() : undefined));
  }

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    turnOnMic: () => {
      choose('on');
      void openMic();
    },
    toggleMute: () => {
      if (!stream) return;
      const next = mic === 'on' ? 'muted' : 'on';
      choose(next);
      setMic(next);
      refresh();
    },
    reopenMic: () => {
      if (stream) void move();
    },
    hear: () => {
      meter.resume();
      playback.retry();
    },
    chooseMicrophone: (id) => {
      if (!stream) {
        saveSettings({ ...settings, microphone: id });
        refresh();
      } else if (id !== (picked ?? deviceOf(currentTrack()))) {
        picked = id;
        void move();
      }
    },
    chooseSpeaker: (id) => {
      const before = speaker;
      const name = devices.speakers.find((device) => device.id === id)?.label ?? '';
      speaker = id;
      speakerNotice = null;
      playback.setSpeaker(id).then(
        () => {
          if (speaker === id) saveSettings({ ...settings, speaker: id });
        },
        () => {
          if (speaker !== id) return;
          speaker = before;
          speakerNotice = { kind: 'speakerRefused', name };
          playback.setSpeaker(before).catch(() => {});
          refresh();
        },
      );
      refresh();
    },
    setProcessing: (key, on) => {
      saveSettings({ ...settings, processing: { ...settings.processing, [key]: on } });
      if (stream) void move();
      else refresh();
    },
    setVolume: (personId, volume) => {
      saveSettings(withVolume(settings, personId, volume));
      for (const { peerId, personId: owner } of session.getStreams()) {
        if (owner === personId) playback.setVolume(peerId, volumeOf(settings, personId));
      }
      refresh();
    },
    dismissNotices: () => {
      micNotice = null;
      speakerNotice = null;
      refresh();
    },
    getLevel: () => meter.level(SELF),
    getChoice: () => choice,
    stop,
  };
};
