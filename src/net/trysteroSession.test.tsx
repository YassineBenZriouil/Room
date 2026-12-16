import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { createController } from '../app/controller';
import { fakeStream } from '../audio/fakeMedia';
import { APP_ID, connectWithTrystero } from './trysteroSession';

const net = vi.hoisted(() => ({ joinRoom: vi.fn(), getRelaySockets: vi.fn() }));
vi.mock('trystero', () => net);

const CODE = 'AAAAAAAAAAAAAAAAAAAAAA';
const CODE_2 = 'BBBBBBBBBBBBBBBBBBBBBA';
const log: string[] = [];

type Handler = (value: unknown) => void;

/** A stand-in for a Trystero room. Peers are { peerId: userId }. */
function makeRoom(code: string) {
  const handlers: Record<string, Set<Handler>> = {};
  const on = (event: string) => (handler: Handler) => {
    (handlers[event] ??= new Set()).add(handler);
    return () => handlers[event]?.delete(handler);
  };
  const peers: Record<string, string> = {};
  const names: Record<string, unknown> = {};
  const streamHandlers = new Set<(stream: MediaStream, context: { peerId: string; userId: string }) => void>();
  let finishLeave = () => {};
  const room = {
    peers,
    names,
    hearMic: (() => false) as (value: unknown, context: { peerId: string }) => unknown,
    validate: (() => false) as (value: unknown) => boolean,
    set: vi.fn(() => Promise.resolve()),
    tellMic: vi.fn<(value: unknown, options: { target: string }) => Promise<boolean>>(() => Promise.resolve(true)),
    emit: (event: string, value: unknown = {}) => act(() => handlers[event]?.forEach((handler) => handler(value))),
    emitStream: (stream: MediaStream, peerId: string) =>
      act(() => streamHandlers.forEach((handler) => handler(stream, { peerId, userId: peers[peerId] ?? '' }))),
    listenerCount: () => Object.values(handlers).reduce((sum, set) => sum + set.size, streamHandlers.size),
    finishLeave: () => finishLeave(),
    api: {
      onUserJoin: on('userJoin'),
      onUserLeave: on('userLeave'),
      onPeerJoin: on('peerJoin'),
      onPeerLeave: on('peerLeave'),
      onError: on('error'),
      getSelf: () => Promise.resolve({ userId: 'me', peerId: 'me-1' }),
      getPeers: () => Object.fromEntries(Object.entries(peers).map(([id, userId]) => [id, { userId }])),
      getUsers: () =>
        Object.fromEntries(
          Object.values(peers)
            .filter((userId) => userId !== 'me')
            .map((userId) => [userId, { peerIds: Object.keys(peers).filter((id) => peers[id] === userId) }]),
        ),
      addStream: vi.fn<(stream: MediaStream, options: { target: string }) => Promise<void>>(() => Promise.resolve()),
      removeStream: vi.fn(),
      replaceTrack: vi.fn<(...args: unknown[]) => Promise<void>>(() => Promise.resolve()),
      ping: vi.fn<(id: string) => Promise<number>>(() => Promise.resolve(30)),
      makeAction: () => ({
        request: room.tellMic,
        onRequest: (handler: typeof room.hearMic) => {
          room.hearMic = handler;
          return () => {};
        },
      }),
      onPeerStream: (handler: (stream: MediaStream, context: { peerId: string; userId: string }) => void) => {
        streamHandlers.add(handler);
        return () => streamHandlers.delete(handler);
      },
      makeUserState: (_: string, __: unknown, config: { validate: (value: unknown) => boolean }) => {
        room.validate = config.validate;
        return { get: (id: string) => names[id] ?? null, set: room.set, onChange: on('profile') };
      },
      leave: vi.fn(() => {
        log.push(`leave ${code}`);
        return new Promise<void>((resolve) => {
          finishLeave = () => {
            log.push(`left ${code}`);
            resolve();
          };
        });
      }),
    },
  };
  return room;
}

let rooms: ReturnType<typeof makeRoom>[] = [];
const room = (index = rooms.length - 1) => {
  const found = rooms[index];
  if (!found) throw new Error('no room was joined');
  return found;
};
const flush = () => act(() => vi.advanceTimersByTimeAsync(0));
const start = async (code = CODE) => {
  const session = connectWithTrystero({ code, name: 'Ana' });
  await flush();
  return session;
};

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  rooms = [];
  log.length = 0;
  net.getRelaySockets.mockReturnValue({ relay: { readyState: WebSocket.OPEN } });
  net.joinRoom.mockReset();
  net.joinRoom.mockImplementation((_: unknown, code: string) => {
    log.push(`join ${code}`);
    rooms.push(makeRoom(code));
    return room().api;
  });
});

afterEach(async () => {
  // Let every pending leave finish, or the next test's join would wait for it.
  for (const each of rooms) {
    if (each.api.leave.mock.calls.length === 0) void each.api.leave();
    each.finishLeave();
  }
  await flush();
  vi.useRealTimers();
});

describe('the Trystero session', () => {
  it('joins with the fixed settings and shares the name at once', async () => {
    const session = await start();
    expect(net.joinRoom).toHaveBeenCalledExactlyOnceWith({ appId: APP_ID, maxUsers: 4, identity: 'local' }, CODE);
    expect(room().set).toHaveBeenCalledWith({ name: 'Ana' });
    session.setName('Sam');
    expect(room().set).toHaveBeenLastCalledWith({ name: 'Sam' });
    expect(session.getSnapshot().selfName).toBe('Sam');
  });

  it('keeps one person per user through a refresh, in the same place', async () => {
    const session = await start();
    expect(session.getSnapshot().status).toBe('waiting');
    Object.assign(room().peers, { p1: 'ana', p2: 'sam' });
    Object.assign(room().names, { ana: { name: 'Ana' }, sam: { name: 'Sam' } });
    room().emit('userJoin');
    expect(session.getSnapshot()).toMatchObject({ status: 'connected', others: [{ name: 'Ana' }, { name: 'Sam' }] });
    room().peers['p3'] = 'ana';
    room().emit('peerJoin', { peerId: 'p3' });
    expect(session.getSnapshot().others).toHaveLength(2);
    delete room().peers['p1'];
    delete room().peers['p3'];
    room().emit('userLeave');
    expect(session.getSnapshot().others.map((p) => p.name)).toEqual(['Sam']);
    room().peers['p4'] = 'ana';
    room().emit('userJoin');
    expect(session.getSnapshot().others.map((p) => p.name)).toEqual(['Ana', 'Sam']);
  });

  it('refuses bad profiles from others', async () => {
    await start();
    const { validate } = room();
    expect(validate({ name: 'Sam' })).toBe(true);
    for (const bad of [null, {}, { name: ' Sam' }, { name: 'x'.repeat(25) }, { name: 'Sam', extra: 1 }, { name: 3 }]) {
      expect(validate(bad)).toBe(false);
    }
  });

  it('notices my own second tab without adding a person', async () => {
    const session = await start();
    room().peers['me-2'] = 'me';
    room().emit('peerJoin', { peerId: 'me-2' });
    expect(session.getSnapshot()).toMatchObject({ status: 'waiting', others: [], openInAnotherTab: true });
    delete room().peers['me-2'];
    room().emit('peerLeave', {});
    expect(session.getSnapshot().openInAnotherTab).toBe(false);
  });

  it('is full only when turned away, and leaves first', async () => {
    const session = await start();
    room().peers['p1'] = 'sam';
    room().emit('userJoin');
    room().emit('error', { code: 'room-full', peerId: 'p9' });
    expect(session.getSnapshot().status).toBe('connected');
    delete room().peers['p1'];
    room().emit('error', { code: 'room-full', peerId: 'p9' });
    expect(session.getSnapshot().status).toBe('full');
    expect(room().api.leave).toHaveBeenCalledOnce();
  });

  it('gives up on the relays after 15 seconds, and recovers if one answers', async () => {
    net.getRelaySockets.mockReturnValue({ relay: { readyState: WebSocket.CONNECTING } });
    const session = await start();
    expect(session.getSnapshot().status).toBe('joining');
    await act(() => vi.advanceTimersByTimeAsync(14_000));
    expect(session.getSnapshot().status).toBe('joining');
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(session.getSnapshot()).toMatchObject({ status: 'unavailable', reason: 'timeout' });
    net.getRelaySockets.mockReturnValue({ relay: { readyState: WebSocket.OPEN } });
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(session.getSnapshot().status).toBe('waiting');
  });

  it('reports failed relays, a browser that is offline, and a failed setup', async () => {
    net.getRelaySockets.mockReturnValue({});
    const session = await start();
    room().emit('error', { code: 'relay-failed' });
    expect(session.getSnapshot().reason).toBe('relays');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => void window.dispatchEvent(new Event('offline')));
    expect(session.getSnapshot().reason).toBe('offline');
    room().emit('error', { code: 'identity-failed' });
    expect(session.getSnapshot().reason).toBe('setup');
    expect(room().api.leave).toHaveBeenCalledOnce();
  });

  it('shows a blocked person until they connect', async () => {
    const session = await start();
    room().emit('error', { code: 'peer-connect-failed', peerId: 'p1' });
    expect(session.getSnapshot()).toMatchObject({ status: 'blocked', someoneBlocked: true });
    room().peers['p2'] = 'sam';
    room().emit('peerJoin', { peerId: 'p2' });
    expect(session.getSnapshot()).toMatchObject({ status: 'connected', someoneBlocked: true });
    room().peers['p1'] = 'ana';
    room().emit('peerJoin', { peerId: 'p1' });
    expect(session.getSnapshot()).toMatchObject({ status: 'connected', someoneBlocked: false });
  });

  it('forgets a blocked person who is not reported again', async () => {
    const session = await start();
    room().emit('error', { code: 'peer-connect-failed', peerId: 'p1' });
    await act(() => vi.advanceTimersByTimeAsync(91_000));
    expect(session.getSnapshot().status).toBe('waiting');
  });

  it('waits for leave() to finish before joining again, and removes its listeners', async () => {
    const first = await start();
    expect(room(0).listenerCount()).toBeGreaterThan(0);
    void first.leave();
    void first.leave();
    expect(first.getSnapshot().status).toBe('left');
    expect(room(0).listenerCount()).toBe(0);
    expect(room(0).api.leave).toHaveBeenCalledOnce();
    await start();
    expect(net.joinRoom).toHaveBeenCalledOnce();
    room(0).finishLeave();
    await flush();
    expect(log).toEqual([`join ${CODE}`, `leave ${CODE}`, `left ${CODE}`, `join ${CODE}`]);
  });

  it('never joins if it was left before its turn came', async () => {
    const session = connectWithTrystero({ code: CODE, name: 'Ana' });
    await session.leave();
    await flush();
    expect(net.joinRoom).not.toHaveBeenCalled();
  });

  it('keeps the same snapshot object while nothing changes', async () => {
    const session = await start();
    const before = session.getSnapshot();
    room().emit('peerLeave', {});
    expect(session.getSnapshot()).toBe(before);
  });
});

describe('audio', () => {
  const targets = () => room().api.addStream.mock.calls.map(([, options]) => options.target);

  it('sends my microphone to people here and to late joiners, once each, but not to my other tab', async () => {
    const session = await start();
    const { stream } = fakeStream();
    Object.assign(room().peers, { p1: 'sam', 'me-2': 'me' });
    room().emit('peerJoin', { peerId: 'p1' });
    expect(targets()).toEqual([]);
    session.setStream(stream);
    expect(targets()).toEqual(['p1']);
    room().peers['p2'] = 'lea';
    room().emit('peerJoin', { peerId: 'p2' });
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(targets()).toEqual(['p1', 'p2']);
  });

  it('tries again when sending fails', async () => {
    const session = await start();
    room().peers['p1'] = 'sam';
    room().api.addStream.mockRejectedValueOnce(new Error('not yet'));
    session.setStream(fakeStream().stream);
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(targets()).toEqual(['p1', 'p1']);
  });

  it('keeps one stream per tab of other people, and drops my own other tab', async () => {
    const session = await start();
    const listener = vi.fn();
    session.subscribe(listener);
    Object.assign(room().peers, { p1: 'sam', 'me-2': 'me' });
    const { stream } = fakeStream();
    room().emitStream(stream, 'p1');
    room().emitStream(fakeStream().stream, 'me-2');
    expect(session.getStreams()).toEqual([{ peerId: 'p1', personId: 'sam', stream }]);
    expect(listener).toHaveBeenCalled();
    delete room().peers['p1'];
    room().emit('peerLeave', { peerId: 'p1' });
    expect(session.getStreams()).toEqual([]);
  });

  it('tells every tab my microphone state, also my own, again after a failure, and once to late joiners', async () => {
    const session = await start();
    const told = () => room().tellMic.mock.calls.map(([value, { target }]) => [(value as { mic: string }).mic, target]);
    Object.assign(room().peers, { p1: 'sam', 'me-2': 'me' });
    room().emit('peerJoin', { peerId: 'p1' });
    expect(told()).toEqual([['off', 'p1'], ['off', 'me-2']]);
    room().tellMic.mockClear();
    room().tellMic.mockRejectedValueOnce(new Error('not yet'));
    session.setMic('muted');
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(told()).toEqual([['muted', 'p1'], ['muted', 'me-2'], ['muted', 'p1']]);
    room().tellMic.mockClear();
    room().peers['p2'] = 'lea';
    room().emit('peerJoin', { peerId: 'p2' });
    expect(told()).toEqual([['muted', 'p2']]);
  });

  it('never shows a person as muted while another of their tabs is live or unknown', async () => {
    const session = await start();
    const mic = () => session.getSnapshot().others[0]?.mic;
    const hear = (peerId: string, value: unknown) => act(() => room().hearMic(value, { peerId }));
    Object.assign(room().peers, { p1: 'sam', p2: 'sam' });
    room().emit('userJoin');
    hear('p1', { mic: 'muted' });
    expect(mic()).toBeNull();
    hear('p2', { mic: 'on' });
    expect(mic()).toBe('on');
    hear('p1', { mic: 'off' });
    hear('p1', { mic: 'muted' });
    expect(mic()).toBe('on');
    for (const bad of [null, {}, 'on', { mic: 'loud' }, { mic: 'muted', extra: 1 }]) {
      expect(room().hearMic(bad, { peerId: 'p2' })).toBe(false);
    }
    expect(mic()).toBe('on');
    delete room().peers['p2'];
    room().emit('peerLeave', { peerId: 'p2' });
    expect(mic()).toBe('muted');
  });

  it('knows when my own other tab is live', async () => {
    const session = await start();
    room().peers['me-2'] = 'me';
    act(() => room().hearMic({ mic: 'on' }, { peerId: 'me-2' }));
    expect(session.getSnapshot()).toMatchObject({ openInAnotherTab: true, liveInAnotherTab: true, others: [] });
  });

  it('replaces the track for everyone who has the stream, and sends it again if that fails', async () => {
    const session = await start();
    const { stream, track } = fakeStream();
    const next = fakeStream().track;
    Object.assign(room().peers, { p1: 'sam', p2: 'lea', 'me-2': 'me' });
    session.setStream(stream);
    const [from, to] = [track, next] as unknown as [MediaStreamTrack, MediaStreamTrack];
    room().api.replaceTrack.mockRejectedValueOnce(new Error('no'));
    await session.replaceTrack(from, to);
    expect(room().api.replaceTrack.mock.calls).toEqual([
      [from, to, { target: 'p1' }],
      [from, to, { target: 'p2' }],
    ]);
    expect(room().api.removeStream).toHaveBeenCalledExactlyOnceWith(stream, { target: 'p1' });
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(targets()).toEqual(['p1', 'p2', 'p1']);
  });

  it('measures the connection to others, and calls an unanswered ping weak', async () => {
    const session = await start();
    Object.assign(room().peers, { p1: 'sam', 'me-2': 'me' });
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    expect(room().api.ping.mock.calls).toEqual([['p1']]);
    expect(session.getSnapshot().others[0]?.quality).toBe('good');
    room().api.ping.mockImplementation(() => new Promise(() => {}));
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(session.getSnapshot().others[0]?.quality).toBe('weak');
  });

  it('drops every stream on leave, and sends nothing afterwards', async () => {
    const session = await start();
    room().peers['p1'] = 'sam';
    room().emitStream(fakeStream().stream, 'p1');
    void session.leave();
    expect(session.getStreams()).toEqual([]);
    session.setStream(fakeStream().stream);
    expect(targets()).toEqual([]);
  });
});

describe('the app with the Trystero session', () => {
  it('joins once under StrictMode, and leaves fully when the hash changes', async () => {
    history.replaceState(null, '', `#${CODE}`);
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    const controller = createController(connectWithTrystero);
    render(
      <StrictMode>
        <App controller={controller} />
      </StrictMode>,
    );
    await user.type(screen.getByLabelText('Your name'), 'Ana');
    await user.click(screen.getByRole('button', { name: 'Join without microphone' }));
    await flush();
    expect(net.joinRoom).toHaveBeenCalledOnce();

    history.replaceState(null, '', `#${CODE_2}`);
    act(() => void window.dispatchEvent(new Event('hashchange')));
    await user.click(screen.getByRole('button', { name: 'Join without microphone' }));
    await flush();
    expect(log).toEqual([`join ${CODE}`, `leave ${CODE}`]);
    room(0).finishLeave();
    await flush();
    expect(log).toEqual([`join ${CODE}`, `leave ${CODE}`, `left ${CODE}`, `join ${CODE_2}`]);
    controller.dispose();
  });
});
