import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSession } from '../net/fakeSession';
import type { Mic } from '../net/types';
import { startCall, type Call } from './call';
import { fakeStream, installAudioContext, installMicrophone } from './fakeMedia';

let call: Call | null = null;
const levels = new Map<MediaStream, number>();
const onChoice = vi.fn();
const flush = () => vi.advanceTimersByTimeAsync(0);

const start = async (choice: Mic, mayAsk = true) => {
  const session = createFakeSession({ code: 'x', name: 'Ana' });
  const started = startCall(session, { choice, mayAsk, onChoice });
  call = started;
  await flush();
  return { session, call: started };
};

beforeEach(() => {
  vi.useFakeTimers();
  levels.clear();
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
    mine.track.dispatchEvent(new Event('ended'));
    expect(call.getSnapshot()).toMatchObject({ mic: 'off', problem: 'lost' });
    expect(session.sent()).toEqual({ stream: null, mic: 'off' });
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
