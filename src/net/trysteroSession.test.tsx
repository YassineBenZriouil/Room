import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { createController } from '../app/controller';
import { fakeStream } from '../audio/fakeMedia';
import { HOLD_MS } from './hold';
import { steadyConnection } from './steady';
import { APP_ID, connectWithTrystero } from './trysteroSession';

const net = vi.hoisted(() => ({ joinRoom: vi.fn(), getRelaySockets: vi.fn(), setRelayConnectivity: vi.fn() }));
const clock = vi.hoisted(() => ({ correctClock: vi.fn(() => Promise.resolve()) }));
vi.mock('trystero', () => net);
vi.mock('./clock', () => clock);
vi.mock('./steady', async (load) => ({ ...(await load<typeof import('./steady')>()), isQuiet: (c: unknown) => c === 'quiet' }));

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
  const quiet = new Set<string>();
  type Gate = (context: { peerId: string; byteLength: number }) => boolean;
  const gates: Record<string, Gate> = {};
  const actions: Record<string, { send: ReturnType<typeof vi.fn>; hear: (value: unknown, context: { peerId: string; userId?: string }) => void }> = {};
  const names: Record<string, unknown> = {};
  const shared = {
    value: null as unknown,
    meta: null as { userId: string; peerId: string } | null,
    validate: (() => false) as (next: unknown, context: { prev: unknown; userId: string; peerId: string }) => boolean,
    set: vi.fn<(value: unknown) => Promise<void>>(() => Promise.resolve()),
  };
  const streamHandlers = new Set<(stream: MediaStream, context: { peerId: string; userId: string }) => void>();
  let finishLeave = () => {};
  const room = {
    peers,
    quiet,
    actions,
    gates,
    names,
    shared,
    hearMic: (() => false) as (value: unknown, context: { peerId: string }) => unknown,
    validate: (() => false) as (value: unknown) => boolean,
    set: vi.fn(() => Promise.resolve()),
    tellMic: vi.fn<(value: unknown, options: { target: string }) => Promise<boolean>>(() => Promise.resolve(true)),
    emit: (event: string, value: unknown = {}) => act(() => handlers[event]?.forEach((handler) => handler(value))),
    /** A peer is gone: Trystero tells about the tab, then about the person. */
    drop: (peerId: string) => {
      const userId = peers[peerId];
      delete peers[peerId];
      room.emit('peerLeave', { peerId, userId });
      room.emit('userLeave', { userId });
    },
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
      getPeers: () => Object.fromEntries(Object.entries(peers).map(([id, userId]) => [id, { userId, connection: quiet.has(id) ? 'quiet' : null }])),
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
      makeAction: (name: string, config?: { kind: string }) => {
        const onReceive = (gate: Gate) => {
          gates[name] = gate;
          return () => {};
        };
        if (config?.kind !== 'request') {
          const action = { send: vi.fn(() => Promise.resolve()), hear: () => {} } as (typeof actions)[string];
          actions[name] = action;
          return {
            onReceive,
            send: action.send,
            onMessage: (handler: typeof action.hear) => {
              action.hear = handler;
              return () => {};
            },
          };
        }
        return {
        onReceive,
        request: room.tellMic,
        onRequest: (handler: typeof room.hearMic) => {
          room.hearMic = handler;
          return () => {};
        },
        };
      },
      makeState: (_: string, __: unknown, config: { validate: typeof shared.validate }) => {
        shared.validate = config.validate;
        return { get: () => shared.value, getMeta: () => shared.meta, set: shared.set, onChange: on('shared') };
      },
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
/** Messages that arrive together cost one refresh. */
const settle = () => act(() => vi.advanceTimersByTimeAsync(50));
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
  net.setRelayConnectivity.mockReset();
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

/** What a phone does to a page in the background: no timer runs, and then time has passed. */
const sleep = async (ms: number) => {
  vi.setSystemTime(Date.now() + ms);
  await act(() => vi.advanceTimersByTimeAsync(500));
};

describe('coming back from the background', () => {
  const meet = async () => {
    const session = await start();
    const connection = Object.assign(new EventTarget(), { close: vi.fn(), getStats: () => Promise.resolve(new Map()) });
    room().peers['p1'] = 'sam';
    const getPeers = room().api.getPeers;
    room().api.getPeers = () =>
      Object.fromEntries(Object.entries(getPeers()).map(([id, peer]) => [id, { ...peer, connection: connection as never }]));
    room().emit('userJoin');
    // Trystero ends the peer when it hears that the connection has closed.
    connection.addEventListener('iceconnectionstatechange', () => room().drop('p1'));
    net.setRelayConnectivity.mockClear();
    return { session, connection };
  };

  it('opens the relays again, and says nothing when the call is still there', async () => {
    const { session, connection } = await meet();
    let answer: (ms: number) => void = () => {};
    room().api.ping.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    await sleep(20_000);
    expect(net.setRelayConnectivity).toHaveBeenCalledTimes(2);
    expect(session.getSnapshot()).toMatchObject({ status: 'connected', away: 'checking' });
    answer(40);
    await flush();
    expect(session.getSnapshot()).toMatchObject({ status: 'connected', away: null });
    expect(connection.close).not.toHaveBeenCalled();
  });

  it('ends a dead connection at once, rejoins, and says so', async () => {
    const { session, connection } = await meet();
    room().api.ping.mockImplementation(() => new Promise(() => {}));
    await sleep(60_000);
    await act(() => vi.advanceTimersByTimeAsync(4_000));
    expect(connection.close).toHaveBeenCalledOnce();
    expect(session.getSnapshot()).toMatchObject({ status: 'reconnecting', away: 'rejoining' });
    // Announced again after the old connection was gone.
    expect(net.setRelayConnectivity).toHaveBeenCalledTimes(4);
    room().peers['p1'] = 'sam';
    room().emit('userJoin');
    expect(session.getSnapshot()).toMatchObject({ status: 'connected', away: 'back' });
    await act(() => vi.advanceTimersByTimeAsync(7_000));
    expect(session.getSnapshot().away).toBeNull();
    expect(room().api.leave).not.toHaveBeenCalled();
  });

  it('alone, only looks for the relays again, without an alarm', async () => {
    const session = await start();
    net.setRelayConnectivity.mockClear();
    net.getRelaySockets.mockReturnValue({ relay: { readyState: WebSocket.CLOSED } });
    await sleep(60_000);
    expect(net.setRelayConnectivity).toHaveBeenCalledTimes(2);
    expect(session.getSnapshot()).toMatchObject({ status: 'joining', away: null });
  });
});

describe('limits on what others send', () => {
  it('refuses messages that are too large or too many, for each tab on its own', async () => {
    await start();
    const { gates } = room();
    const pass = (name: string, peerId: string, byteLength: number) => gates[name]?.({ peerId, byteLength });
    expect(pass('mic', 'p1', 5_000)).toBe(false);
    expect(pass('table', 'p1', 16_385)).toBe(false);
    const many = (name: string, peerId: string) => Array.from({ length: 1_000 }, () => pass(name, peerId, 100)).filter(Boolean).length;
    expect(many('group', 'p1')).toBeLessThan(40);
    expect(many('mic', 'p2')).toBeLessThan(40);
    expect(many('table', 'p1')).toBeLessThan(300);
    // A whole drawing arrives in up to 65 parts.
    expect(many('table', 'p2')).toBeGreaterThan(100);
  });

  it('closes the fifth tab of one person', async () => {
    await start();
    const close = vi.fn();
    const getPeers = room().api.getPeers;
    room().api.getPeers = () =>
      Object.fromEntries(Object.entries(getPeers()).map(([id, peer]) => [id, { ...peer, connection: Object.assign(new EventTarget(), { close }) as never }]));
    for (let tab = 1; tab <= 5; tab++) {
      room().peers[`p${tab}`] = 'sam';
      room().emit('peerJoin', { peerId: `p${tab}`, userId: 'sam' });
      expect(close).toHaveBeenCalledTimes(tab === 5 ? 1 : 0);
    }
  });
});

describe('the Trystero session', () => {
  it('corrects the clock before it joins', async () => {
    let finish = () => {};
    clock.correctClock.mockReturnValueOnce(new Promise((resolve) => (finish = () => resolve(undefined))));
    const session = await start();
    expect(net.joinRoom).not.toHaveBeenCalled();
    finish();
    await flush();
    expect(net.joinRoom).toHaveBeenCalledOnce();
    expect(session.getSnapshot().status).toBe('waiting');
  });

  it('joins with the fixed settings and shares the name at once', async () => {
    const session = await start();
    expect(net.joinRoom).toHaveBeenCalledExactlyOnceWith({ appId: APP_ID, maxUsers: 4, identity: expect.any(Function) as unknown, maxReceiveBytes: 262_144 }, CODE);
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
    const list = () => session.getSnapshot().others.map((p) => [p.name, p.connection]);
    room().drop('p1');
    expect(list()).toEqual([['Ana', 'connected'], ['Sam', 'connected']]);
    room().drop('p3');
    delete room().names['ana'];
    expect(list()).toEqual([['Ana', 'reconnecting'], ['Sam', 'connected']]);
    room().peers['p4'] = 'ana';
    room().emit('userJoin');
    expect(list()).toEqual([['Ana', 'connected'], ['Sam', 'connected']]);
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
    room().drop('p1');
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

describe('resilience', () => {
  const people = (session: ReturnType<typeof connectWithTrystero>) =>
    session.getSnapshot().others.map(({ id, connection }) => `${id} ${connection}`);

  it('removes a person at once after a goodbye, and waits for one who dropped', async () => {
    const session = await start();
    Object.assign(room().peers, { p1: 'ana', p2: 'sam' });
    room().emit('userJoin');
    room().actions['goodbye']?.hear(true, { peerId: 'p1' });
    room().drop('p1');
    expect(people(session)).toEqual(['sam connected']);
    room().drop('p2');
    expect(people(session)).toEqual(['sam reconnecting']);
    expect(session.getSnapshot()).toMatchObject({ status: 'reconnecting', reason: null });
    await act(() => vi.advanceTimersByTimeAsync(HOLD_MS - 1_000));
    expect(people(session)).toEqual(['sam reconnecting']);
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(people(session)).toEqual([]);
    expect(session.getSnapshot().status).toBe('waiting');
  });

  it('keeps a person whose other tab is still here, whatever one tab says', async () => {
    const session = await start();
    Object.assign(room().peers, { p1: 'ana', p2: 'ana' });
    room().emit('userJoin');
    room().actions['goodbye']?.hear(true, { peerId: 'p1' });
    room().drop('p1');
    expect(people(session)).toEqual(['ana connected']);
    room().drop('p2');
    expect(people(session)).toEqual(['ana reconnecting']);
  });

  it('shows a quiet connection as reconnecting, and sends nothing again when it heals', async () => {
    const session = await start();
    room().peers['p1'] = 'sam';
    session.setStream(fakeStream().stream);
    room().quiet.add('p1');
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(people(session)).toEqual(['sam reconnecting']);
    room().quiet.clear();
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(people(session)).toEqual(['sam connected']);
    expect(room().api.addStream).toHaveBeenCalledOnce();
  });

  it('sends the sound and the microphone state again to a peer who returns with the same id', async () => {
    const session = await start();
    room().peers['p1'] = 'sam';
    session.setStream(fakeStream().stream);
    session.setMic('on');
    room().emit('peerJoin', { peerId: 'p1' });
    room().api.addStream.mockClear();
    room().tellMic.mockClear();
    room().drop('p1');
    room().peers['p1'] = 'sam';
    room().emit('peerJoin', { peerId: 'p1' });
    expect(room().api.addStream).toHaveBeenCalledOnce();
    expect(room().tellMic).toHaveBeenCalledExactlyOnceWith({ mic: 'on' }, expect.objectContaining({ target: 'p1' }));
  });

  it('does not blame the network of someone who was connected before', async () => {
    const session = await start();
    room().peers['p1'] = 'sam';
    room().emit('peerJoin', { peerId: 'p1' });
    room().drop('p1');
    room().emit('error', { code: 'peer-connect-failed', peerId: 'p1' });
    expect(session.getSnapshot().someoneBlocked).toBe(false);
  });

  it('says goodbye before it leaves, but never waits long', async () => {
    const session = await start();
    room().peers['p1'] = 'sam';
    room().emit('userJoin');
    const send = room().actions['goodbye']?.send;
    send?.mockImplementation(() => new Promise(() => {}));
    void session.leave();
    expect(session.getSnapshot().status).toBe('left');
    expect(send).toHaveBeenCalledOnce();
    expect(room().api.leave).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(room().api.leave).toHaveBeenCalledOnce();
  });

  it('explains an incomplete group once it has lasted, and tries again with growing waits', async () => {
    const session = await start();
    Object.assign(room().names, { sam: { name: 'Sam' } });
    room().peers['p1'] = 'sam';
    room().emit('userJoin');
    const tell = (reach: unknown) => act(() => room().actions['group']?.hear({ reach, names: { lea: 'Lea' } }, { peerId: 'p1' }));
    tell({ sam: ['me', 'lea'], lea: ['sam'] });
    expect(session.getSnapshot().gaps).toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(11_000));
    expect(session.getSnapshot().gaps).toEqual([{ you: true, names: ['Lea'] }]);
    expect(net.setRelayConnectivity.mock.calls).toEqual([['offline'], ['auto']]);
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(net.setRelayConnectivity).toHaveBeenCalledTimes(4);
    tell({ sam: ['me'] });
    expect(session.getSnapshot().gaps).toEqual([]);
    tell({ sam: ['<b>'] });
    tell('junk');
    expect(session.getSnapshot().gaps).toEqual([]);
  });

  it('tells each person who reaches whom, once per change', async () => {
    await start();
    Object.assign(room().peers, { p1: 'sam', 'me-2': 'me' });
    room().emit('peerJoin', { peerId: 'p1' });
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(room().actions['group']?.send.mock.calls).toEqual([[{ reach: { me: ['sam'] }, names: {} }, { target: 'p1' }]]);
  });

  it('gives up the last place when someone else has it, and says goodbye', async () => {
    const session = await start();
    room().peers['p1'] = 'c';
    room().emit('userJoin');
    act(() =>
      room().actions['group']?.hear(
        { reach: { c: ['a', 'b', 'me'], a: ['b', 'c', 'd'], b: ['a', 'c', 'd'] }, names: {} },
        { peerId: 'p1' },
      ),
    );
    expect(session.getSnapshot().status).toBe('connected');
    await act(() => vi.advanceTimersByTimeAsync(3_500));
    expect(session.getSnapshot().status).toBe('full');
    expect(room().actions['goodbye']?.send).toHaveBeenCalledOnce();
  });

  it('looks for the others again when all of them are gone, with growing waits', async () => {
    await start();
    room().peers['p1'] = 'sam';
    room().emit('userJoin');
    room().drop('p1');
    await act(() => vi.advanceTimersByTimeAsync(HOLD_MS + 30_000));
    expect(net.setRelayConnectivity.mock.calls.filter(([mode]) => mode === 'auto')).toHaveLength(3);
  });

  it('looks for the relays at once when asked', async () => {
    net.getRelaySockets.mockReturnValue({});
    const session = await start();
    room().emit('error', { code: 'relay-failed' });
    session.retry();
    expect(session.getSnapshot().status).toBe('joining');
    expect(net.setRelayConnectivity.mock.calls).toEqual([['offline'], ['auto']]);
  });

  it('gives Trystero the steady connection where the browser has WebRTC', async () => {
    vi.stubGlobal('RTCPeerConnection', class extends EventTarget {});
    await start();
    const [config] = net.joinRoom.mock.calls[0] as [{ rtcPolyfill?: unknown }];
    expect(config.rtcPolyfill).toBeTypeOf('function');
    vi.unstubAllGlobals();
    expect(steadyConnection()).toBeNull();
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
    await settle();
    expect(mic()).toBeNull();
    hear('p2', { mic: 'on' });
    await settle();
    expect(mic()).toBe('on');
    hear('p1', { mic: 'off' });
    hear('p1', { mic: 'muted' });
    await settle();
    expect(mic()).toBe('on');
    for (const bad of [null, {}, 'on', { mic: 'loud' }, { mic: 'muted', extra: 1 }]) {
      expect(room().hearMic(bad, { peerId: 'p2' })).toBe(false);
    }
    expect(mic()).toBe('on');
    room().drop('p2');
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

describe('the link for the game table', () => {
  const open = async () => {
    const session = await start();
    const link = session.getTableLink()!;
    const changed = vi.fn();
    link.subscribe(changed);
    return { session, link, changed };
  };

  it('lists everyone with their tabs, my own other tabs too, and says who is reconnecting', async () => {
    const { link, changed } = await open();
    expect(link.me).toEqual({ person: 'me', tab: 'me-1' });
    expect(link.getPeople()).toEqual([{ id: 'me', name: 'Ana', tabs: ['me-1'], here: true }]);
    Object.assign(room().peers, { p1: 'sam', p2: 'me', p3: 'sam' });
    room().names['sam'] = { name: 'Sam' };
    room().emit('peerJoin', { peerId: 'p1' });
    expect(changed).toHaveBeenCalled();
    const people = link.getPeople();
    expect(people).toEqual([
      { id: 'me', name: 'Ana', tabs: ['me-1', 'p2'], here: true },
      { id: 'sam', name: 'Sam', tabs: ['p1', 'p3'], here: true },
    ]);
    room().emit('peerJoin', { peerId: 'p1' });
    expect(link.getPeople()).toBe(people);
    // A second tab of someone is not news for the room, but it is for the table.
    changed.mockClear();
    room().drop('p3');
    expect(changed).toHaveBeenCalled();
    room().quiet.add('p1');
    room().emit('userJoin');
    expect(link.getPeople()[1]).toEqual({ id: 'sam', name: 'Sam', tabs: [], here: false });
    room().drop('p1');
    expect(link.getPeople()[1]).toMatchObject({ id: 'sam', here: false });
    await act(() => vi.advanceTimersByTimeAsync(HOLD_MS + 1_000));
    expect(link.getPeople()).toHaveLength(1);
  });

  it('sends to one person or to everyone, and takes the sender from Trystero', async () => {
    const { link } = await open();
    const table = room().actions['table']!;
    link.send({ t: 'x' }, 'sam');
    link.send({ t: 'y' }, null);
    expect(table.send.mock.calls).toEqual([[{ t: 'x' }, { target: 'sam' }], [{ t: 'y' }, {}]]);
    const heard = vi.fn();
    link.onMessage(heard);
    table.hear({ person: 'ana' }, { userId: 'sam', peerId: 'p1' });
    expect(heard).toHaveBeenCalledExactlyOnceWith({ person: 'ana' }, { person: 'sam', tab: 'p1' });
  });

  it('gives the shared value as one object until it changes, and only accepts its real host', async () => {
    const { session, link, changed } = await open();
    expect(link.getShared()).toBeNull();
    const { shared } = room();
    shared.value = { v: 1, move: 1, host: 'sam', tab: 'p1', table: null };
    shared.meta = { userId: 'sam', peerId: 'p1' };
    room().emit('shared');
    expect(changed).toHaveBeenCalledOnce();
    const value = link.getShared();
    expect(value).toEqual({ value: shared.value, writer: { person: 'sam', tab: 'p1' } });
    expect(link.getShared()).toBe(value);
    expect(shared.validate(shared.value, { prev: null, userId: 'sam', peerId: 'p1' })).toBe(true);
    expect(shared.validate(shared.value, { prev: null, userId: 'zoe', peerId: 'p9' })).toBe(false);
    expect(shared.validate({ x: 1 }, { prev: null, userId: 'sam', peerId: 'p1' })).toBe(false);
    shared.set.mockRejectedValueOnce(new Error('too large'));
    link.setShared('x');
    void session.leave();
    link.setShared('y');
    link.send('z', null);
    expect(shared.set).toHaveBeenCalledExactlyOnceWith('x');
    expect(room().actions['table']!.send).not.toHaveBeenCalled();
  });
});
