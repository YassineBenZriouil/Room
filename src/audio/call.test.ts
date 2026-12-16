import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSession } from '../net/fakeSession';
import type { Mic } from '../net/types';
import { startCall, type Call } from './call';
import { fakeStream, installAudioContext, installDevices, installMicrophone } from './fakeMedia';
import { DEFAULT_SOUND, type SoundSettings } from './settings';

let call: Call | null = null;
const levels = new Map<MediaStream, number>();
const onChoice = vi.fn();
const onSound = vi.fn();
const flush = () => vi.advanceTimersByTimeAsync(0);

const start = async (choice: Mic, mayAsk = true, sound: SoundSettings = DEFAULT_SOUND) => {
  const session = createFakeSession({ code: 'x', name: 'Ana' });
  const started = startCall(session, { choice, mayAsk, onChoice, sound, onSound });
  call = started;
  await flush();
  return { session, call: started };
};

beforeEach(() => {
  vi.useFakeTimers();
  levels.clear();
  onSound.mockClear();
  installAudioContext(levels);
});
afterEach(() => {
  call?.stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('my microphone', () => {
  it('opens, is sent and is reported as on', async () => {
    const mine = fakeStream();
    installMicrophone(() => Promise.resolve(mine.stream));
    const { session, call } = await start('on');
    expect(session.sent()).toEqual({ stream: mine.stream, mic: 'on' });
    expect(call.getSnapshot()).toMatchObject({ mic: 'on', asking: false, problem: null });
  });

  it('is never asked for without a microphone choice', async () => {
    const getUserMedia = installMicrophone(() => Promise.resolve(fakeStream().stream));
    const { session } = await start('off');
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(session.sent()).toEqual({ stream: null, mic: 'off' });
  });

  it('mutes by turning the track off, and tells the others', async () => {
    const mine = fakeStream();
    installMicrophone(() => Promise.resolve(mine.stream));
    const { session, call } = await start('on');
    call.toggleMute();
    expect(mine.track.enabled).toBe(false);
    expect(mine.track.readyState).toBe('live');
    expect(session.sent().mic).toBe('muted');
    expect(onChoice).toHaveBeenLastCalledWith('muted');
    call.toggleMute();
    expect(mine.track.enabled).toBe(true);
    expect(session.sent().mic).toBe('on');
  });

  it('after a refresh opens silently and stays muted, but never asks', async () => {
    const mine = fakeStream();
    let getUserMedia = installMicrophone(() => Promise.resolve(mine.stream), 'granted');
    const { session, call: first } = await start('muted', false);
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(mine.track.enabled).toBe(false);
    expect(session.sent().mic).toBe('muted');
    first.stop();

    getUserMedia = installMicrophone(() => Promise.resolve(mine.stream), 'prompt');
    const { call: second } = await start('on', false);
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(second.getSnapshot()).toMatchObject({ mic: 'off', problem: null });
  });

  it('keeps the person as a listener when refused, and can try again', async () => {
    installMicrophone(() => Promise.reject(new DOMException('', 'NotAllowedError')));
    const { session, call } = await start('on');
    expect(call.getSnapshot()).toMatchObject({ mic: 'off', asking: false, problem: 'denied' });
    expect(session.sent()).toEqual({ stream: null, mic: 'off' });
    const mine = fakeStream();
    installMicrophone(() => Promise.resolve(mine.stream));
    call.turnOnMic();
    expect(call.getSnapshot()).toMatchObject({ asking: true, problem: null });
    await flush();
    expect(session.sent()).toEqual({ stream: mine.stream, mic: 'on' });
  });

  it('says so when the device goes away', async () => {
    const mine = fakeStream();
    installMicrophone(() => Promise.resolve(mine.stream));
    const { session, call } = await start('on');
    mine.track.readyState = 'ended';
    mine.track.dispatchEvent(new Event('ended'));
    await flush();
    expect(call.getSnapshot()).toMatchObject({ mic: 'off', problem: 'lost' });
    expect(session.sent()).toEqual({ stream: null, mic: 'off' });
  });

  it('tells everyone when the system holds it back, and recovers by itself', async () => {
    const mine = fakeStream();
    installMicrophone(() => Promise.resolve(mine.stream));
    const { session, call } = await start('on');
    const set = (muted: boolean) => {
      mine.track.muted = muted;
      mine.track.dispatchEvent(new Event(muted ? 'mute' : 'unmute'));
    };
    // A headset that takes over stops it only for a moment.
    set(true);
    set(false);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(call.getSnapshot().held).toBe(false);
    set(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(call.getSnapshot()).toMatchObject({ mic: 'on', held: true, selfSpeaking: false });
    expect(session.sent().mic).toBe('muted');
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play');
    session.receive([{ peerId: 'p1', personId: 'sam', stream: fakeStream().stream }]);
    play.mockClear();
    set(false);
    expect(call.getSnapshot().held).toBe(false);
    expect(session.sent().mic).toBe('on');
    // Sound that the phone call stopped is started again too.
    expect(play).toHaveBeenCalledOnce();
    expect(onChoice).not.toHaveBeenCalled();
  });

  it('can be opened again by hand when the system does not give it back', async () => {
    const devices = installDevices({ microphones: ['built-in'] });
    const { session, call } = await start('on');
    const first = devices.opened[0]!;
    first.muted = true;
    first.dispatchEvent(new Event('mute'));
    await vi.advanceTimersByTimeAsync(1_000);
    call.reopenMic();
    await vi.advanceTimersByTimeAsync(0);
    expect(devices.opened).toHaveLength(2);
    expect(first.readyState).toBe('ended');
    expect(call.getSnapshot()).toMatchObject({ mic: 'on', held: false, problem: null });
    expect(session.sent().mic).toBe('on');
  });

  it('lost in the background, opens again on return', async () => {
    const devices = installDevices({ microphones: ['built-in'] });
    const { call } = await start('on');
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    devices.broken.add('built-in');
    devices.opened[0]!.readyState = 'ended';
    devices.opened[0]!.dispatchEvent(new Event('ended'));
    await vi.advanceTimersByTimeAsync(3_000);
    expect(call.getSnapshot()).toMatchObject({ mic: 'off', problem: 'lost' });
    devices.broken.clear();
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(call.getSnapshot()).toMatchObject({ mic: 'on', problem: null });
  });

  it('is released on stop, and when the room turns out to be full', async () => {
    const { close } = installAudioContext(levels);
    const first = fakeStream();
    installMicrophone(() => Promise.resolve(first.stream));
    (await start('on')).call.stop();
    expect(first.track.readyState).toBe('ended');
    expect(close).toHaveBeenCalledOnce();

    const second = fakeStream();
    installMicrophone(() => Promise.resolve(second.stream));
    const { session } = await start('on');
    session.update({ status: 'full' });
    expect(second.track.readyState).toBe('ended');
  });

  it('is released if permission arrives after leaving', async () => {
    const late = fakeStream();
    let allow = () => {};
    installMicrophone(() => new Promise((resolve) => (allow = () => resolve(late.stream))));
    const { session, call } = await start('on');
    call.stop();
    allow();
    await flush();
    expect(late.track.readyState).toBe('ended');
    expect(session.sent().stream).toBeNull();
  });
});

describe('what I hear', () => {
  it('plays each stream once, and stops it when the person leaves', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play');
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause');
    const { session } = await start('off');
    const sam = { peerId: 'p1', personId: 'sam', stream: fakeStream().stream };
    session.receive([sam]);
    session.receive([sam]);
    expect(play).toHaveBeenCalledOnce();
    session.receive([]);
    expect(pause).toHaveBeenCalledOnce();
  });

  it('asks for a click when the browser blocks sound', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play');
    play.mockRejectedValueOnce(new DOMException('', 'NotAllowedError'));
    const { session, call } = await start('off');
    session.receive([{ peerId: 'p1', personId: 'sam', stream: fakeStream().stream }]);
    await flush();
    expect(call.getSnapshot().soundBlocked).toBe(true);
    call.hear();
    await flush();
    expect(call.getSnapshot().soundBlocked).toBe(false);
  });

  it('shows who is speaking, with a short hold', async () => {
    const mine = fakeStream();
    const sam = fakeStream();
    installMicrophone(() => Promise.resolve(mine.stream));
    const { session, call } = await start('on');
    session.receive([{ peerId: 'p1', personId: 'sam', stream: sam.stream }]);
    levels.set(sam.stream, 0.3).set(mine.stream, 0.3);
    await vi.advanceTimersByTimeAsync(100);
    expect(call.getSnapshot()).toMatchObject({ speaking: ['sam'], selfSpeaking: true });
    levels.clear();
    await vi.advanceTimersByTimeAsync(300);
    expect(call.getSnapshot().speaking).toEqual(['sam']);
    await vi.advanceTimersByTimeAsync(400);
    expect(call.getSnapshot()).toMatchObject({ speaking: [], selfSpeaking: false });
  });
});

describe('changing devices', () => {
  const two = { microphones: ['built-in', 'headset'] };

  it('switches the microphone without sending a new stream, and remembers it', async () => {
    const { opened } = installDevices(two);
    const { session, call } = await start('on');
    const { stream } = session.sent();
    call.chooseMicrophone('headset');
    await flush();
    expect(session.replaced()).toEqual([[opened[0], opened[1]]]);
    expect(session.sent().stream).toBe(stream);
    expect(stream?.getAudioTracks()).toEqual([opened[1]]);
    expect(opened.map((track) => track.readyState)).toEqual(['ended', 'live']);
    expect(call.getSnapshot()).toMatchObject({ mic: 'on', sound: { microphone: 'headset' }, notices: [] });
    expect(onSound).toHaveBeenLastCalledWith({ ...DEFAULT_SOUND, microphone: 'headset' });
  });

  it('keeps a muted person muted, also when they mute during the switch', async () => {
    const { opened } = installDevices(two);
    const { session, call } = await start('muted');
    call.chooseMicrophone('headset');
    await flush();
    expect(opened[1]?.enabled).toBe(false);
    expect(session.sent().mic).toBe('muted');
    call.toggleMute();
    call.chooseMicrophone('built-in');
    call.toggleMute();
    await flush();
    expect(opened).toHaveLength(3);
    expect(opened[2]?.enabled).toBe(false);
  });

  it('keeps only the last of several quick choices', async () => {
    const { opened } = installDevices({ microphones: ['a', 'b', 'c'] });
    const { call } = await start('on');
    call.chooseMicrophone('b');
    call.chooseMicrophone('c');
    expect(call.getSnapshot().sound.microphone).toBe('c');
    await flush();
    expect(call.getSnapshot().sound.microphone).toBe('c');
    expect(opened.filter((track) => track.readyState === 'live')).toHaveLength(1);
  });

  it('keeps the old microphone when the new one cannot start', async () => {
    const { opened, broken } = installDevices(two);
    broken.add('headset');
    const { call } = await start('on');
    await flush();
    call.chooseMicrophone('headset');
    await flush();
    expect(opened[0]?.readyState).toBe('live');
    expect(call.getSnapshot()).toMatchObject({
      mic: 'on',
      problem: null,
      sound: { microphone: 'built-in' },
      notices: [{ kind: 'micRefused', name: 'Label of headset' }],
    });
    expect(onSound).not.toHaveBeenCalled();
  });

  it('moves to another microphone when one is unplugged, and stays muted', async () => {
    const { opened, unplug } = installDevices(two);
    const { session, call } = await start('muted', true, { ...DEFAULT_SOUND, microphone: 'headset' });
    unplug('headset');
    await flush();
    expect(session.replaced()).toHaveLength(1);
    expect(opened[1]?.enabled).toBe(false);
    expect(call.getSnapshot()).toMatchObject({
      mic: 'muted',
      notices: [{ kind: 'micMoved', from: 'Label of headset', to: 'Label of built-in' }],
    });
    call.dismissNotices();
    expect(call.getSnapshot().notices).toEqual([]);
  });

  it('explains it when the only microphone is unplugged, after a second try', async () => {
    const { unplug } = installDevices({ microphones: ['headset'] });
    const { session, call } = await start('on');
    unplug('headset');
    await flush();
    expect(call.getSnapshot().mic).toBe('on');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(call.getSnapshot()).toMatchObject({ mic: 'off', problem: 'lost' });
    expect(session.sent()).toEqual({ stream: null, mic: 'off' });
  });

  it('uses another microphone when the saved one is missing at the start, and says so', async () => {
    installDevices(two);
    const { call } = await start('on', true, { ...DEFAULT_SOUND, microphone: 'gone' });
    expect(call.getSnapshot()).toMatchObject({
      mic: 'on',
      notices: [{ kind: 'micMoved', from: null, to: 'Label of built-in' }],
    });
    expect(onSound).not.toHaveBeenCalled();
  });

  it('opens the same microphone again to change its processing', async () => {
    const { opened } = installDevices(two);
    const { call } = await start('on', true, { ...DEFAULT_SOUND, microphone: 'headset' });
    call.setProcessing('noiseSuppression', false);
    await flush();
    expect(opened[1]?.getSettings()).toMatchObject({ deviceId: 'headset', noiseSuppression: false, echoCancellation: true });
    expect(call.getSnapshot().sound.processing.noiseSuppression).toBe(false);
  });

  it('stops the same microphone before opening it again, or Chromium keeps the old processing', async () => {
    const { opened, getUserMedia } = installDevices(two);
    const { call } = await start('on');
    const states: string[] = [];
    const open = getUserMedia.getMockImplementation()!;
    getUserMedia.mockImplementation((constraints) => {
      states.push(opened[0]?.readyState ?? '');
      return open(constraints);
    });
    call.setProcessing('echoCancellation', false);
    call.setProcessing('autoGainControl', false);
    await flush();
    expect(states[0]).toBe('ended');
    expect(opened.filter((track) => track.readyState === 'live')).toHaveLength(1);
    expect(opened.at(-1)?.getSettings()).toMatchObject({ echoCancellation: false, autoGainControl: false });
    expect(call.getSnapshot()).toMatchObject({ mic: 'on', notices: [] });
  });

  it('releases a microphone that opens after leaving in the middle of a switch', async () => {
    const { opened } = installDevices(two);
    const { call } = await start('on');
    call.chooseMicrophone('headset');
    call.stop();
    await flush();
    expect(opened).toHaveLength(2);
    expect(opened.every((track) => track.readyState === 'ended')).toBe(true);
  });

  it('sets the volume and speaker of each person, also for those who come later', async () => {
    const sinks: string[] = [];
    Object.defineProperty(HTMLMediaElement.prototype, 'setSinkId', {
      configurable: true,
      value: (id: string) => Promise.resolve(void sinks.push(id)),
    });
    const volumes: number[] = [];
    const volume = vi.spyOn(HTMLMediaElement.prototype, 'volume', 'set').mockImplementation((v) => void volumes.push(v));
    try {
      const { unplug } = installDevices({ ...two, speakers: ['default', 'desk'] });
      const { session, call } = await start('on');
      call.setVolume('sam', 0.4);
      call.chooseSpeaker('desk');
      await flush();
      expect(onSound).toHaveBeenLastCalledWith({ ...DEFAULT_SOUND, speaker: 'desk', volumes: { sam: 0.4 } });
      volumes.length = 0;
      session.receive([{ peerId: 'p1', personId: 'sam', stream: fakeStream().stream }]);
      expect(volumes).toEqual([0.4]);
      expect(sinks).toEqual(['desk']);
      call.setVolume('sam', 1);
      expect(volumes).toEqual([0.4, 1]);
      unplug('desk');
      await flush();
      expect(call.getSnapshot()).toMatchObject({
        sound: { speaker: 'default' },
        notices: [{ kind: 'speakerMoved', from: 'Label of desk' }],
      });
    } finally {
      volume.mockRestore();
      Reflect.deleteProperty(HTMLMediaElement.prototype, 'setSinkId');
    }
  });
});
