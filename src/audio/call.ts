// The audio side of one stay in a room: my microphone, what I hear, and who is speaking. Like the
// session, it lives outside React and is finished after stop().
import type { Mic, RoomSession } from '../net/types';
import { createMeter } from './meter';
import { isMicrophoneAllowed, micProblem, openMicrophone, stopStream, type MicProblem } from './microphone';
import { createPlayback } from './playback';

const SELF = 'self';

export interface CallSnapshot {
  mic: Mic;
  /** The browser is asking the person for permission. */
  asking: boolean;
  problem: MicProblem | null;
  selfSpeaking: boolean;
  /** Person ids, not tabs. */
  speaking: readonly string[];
  /** The browser is waiting for a click before it plays anything. */
  soundBlocked: boolean;
}

export interface Call {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => CallSnapshot;
  /** Call it from a click, because the browser may ask for permission. */
  turnOnMic: () => void;
  toggleMute: () => void;
  hear: () => void;
  /** What the person chose, even if the microphone could not be opened. */
  getChoice: () => Mic;
  stop: () => void;
}

export interface CallOptions {
  choice: Mic;
  /** False after a refresh: then the microphone opens only if the browser will not ask. */
  mayAsk: boolean;
  onChoice: (choice: Mic) => void;
}

export type StartCall = (session: RoomSession, options: CallOptions) => Call;

export const startCall: StartCall = (session, { choice: firstChoice, mayAsk, onChoice }) => {
  const listeners = new Set<() => void>();
  const heard = new Map<string, MediaStream>();
  let choice = firstChoice;
  let mic: Mic = 'off';
  let asking = false;
  let problem: MicProblem | null = null;
  let stream: MediaStream | null = null;
  let stopped = false;

  const read = (): CallSnapshot => ({
    mic,
    asking,
    problem,
    selfSpeaking: mic === 'on' && meter.isSpeaking(SELF),
    speaking: [
      ...new Set(
        session
          .getStreams()
          .filter(({ peerId }) => meter.isSpeaking(peerId))
          .map(({ personId }) => personId),
      ),
    ],
    soundBlocked: playback.isBlocked(),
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

  const setMic = (next: Mic) => {
    mic = next;
    for (const track of stream?.getAudioTracks() ?? []) track.enabled = next === 'on';
    session.setMic(next);
  };

  const closeMic = () => {
    if (!stream) return;
    meter.remove(SELF);
    session.setStream(null);
    stopStream(stream);
    stream = null;
  };

  const openMic = async () => {
    if (stopped || asking || stream) return;
    asking = true;
    problem = null;
    refresh();
    try {
      const opened = await openMicrophone();
      // The person may have left while the browser was still asking.
      if (stopped) {
        stopStream(opened);
        return;
      }
      stream = opened;
      for (const track of opened.getAudioTracks()) {
        // Fires when the device goes away, not when we stop the track ourselves.
        track.addEventListener('ended', () => {
          if (stream !== opened) return;
          closeMic();
          setMic('off');
          problem = 'lost';
          refresh();
        });
      }
      // Muted before it is sent, so a muted person is never heard for a moment.
      setMic(choice === 'muted' ? 'muted' : 'on');
      session.setStream(opened);
      meter.add(SELF, opened);
      // An open microphone is often enough for the browser to allow sound.
      playback.retry();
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
    for (const { peerId, stream: incoming } of streams) {
      if (heard.get(peerId) === incoming) continue;
      heard.set(peerId, incoming);
      // Chromium measures a remote stream only while an element plays it.
      playback.play(peerId, incoming);
      meter.add(peerId, incoming);
    }
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    unsubscribe();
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

  const unsubscribe = session.subscribe(followSession);
  document.addEventListener('click', meter.resume);
  document.addEventListener('keydown', meter.resume);
  followSession();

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
    hear: () => {
      meter.resume();
      playback.retry();
    },
    getChoice: () => choice,
    stop,
  };
};
