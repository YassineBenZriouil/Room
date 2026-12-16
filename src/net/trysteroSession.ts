import { getRelaySockets, joinRoom } from 'trystero';
import { isCleanName } from '../room/name';
import { deriveStatus, wasTurnedAway, type RoomFacts } from './status';
import type { Connect, Mic, Person, RemoteStream, RoomSnapshot } from './types';

/**
 * Never change this after release: versions with different IDs cannot meet. It also decides which
 * 5 of Trystero's 30 default relays are used; this suffix picks five that were tested and worked.
 */
export const APP_ID = 'room-3b8edaa738cf';
export const MAX_PEOPLE = 4;

// Relay sockets have no "open" event we can listen to, so their state is read on a timer.
const POLL_MS = 500;
// Trystero retries a blocked person and reports again if it fails again. If no report comes for
// this long, the person has probably gone, so the message should go too.
const BLOCKED_MEMORY_MS = 90_000;

type Profile = { name: string };
type Voice = { mic: Mic };
type Room = ReturnType<typeof joinRoom>;

// Trystero throws if a room is opened while it is still open, so each join waits for the
// leave() before it.
let previousLeave: Promise<unknown> = Promise.resolve();

const hasOpenRelay = () =>
  Object.values(getRelaySockets()).some((socket) => socket.readyState === WebSocket.OPEN);

const isMic = (value: unknown): value is Mic => value === 'on' || value === 'muted' || value === 'off';

export const connectWithTrystero: Connect = ({ code, name }) => {
  const listeners = new Set<() => void>();
  const cleanups: (() => void)[] = [];
  const blocked = new Map<string, number>();
  // First seen first, so that a refresh does not move a person in the list.
  const order: string[] = [];

  let room: Room | null = null;
  let readName: (id: string) => string | null = () => null;
  let writeName: (next: string) => void = () => {};
  let readMic: (id: string) => Mic | null = () => null;
  let writeMic: (next: Mic) => void = () => {};
  // One stream per tab of another person.
  const streams = new Map<string, RemoteStream>();
  let outgoing: MediaStream | null = null;
  const sentTo = new Set<string>();
  let selfName = name;
  let selfMic: Mic = 'off';
  let selfId: string | null = null;
  let ended: RoomFacts['ended'] = null;
  let broken: RoomFacts['broken'] = window.isSecureContext === false ? 'insecure' : null;
  let relayFailed = false;
  let lastRelayAt = Date.now();
  let leaving: Promise<void> | null = null;

  const readOthers = (): Person[] => {
    const ids = room ? Object.keys(room.getUsers()) : [];
    for (const id of ids) if (!order.includes(id)) order.push(id);
    return order.filter((id) => ids.includes(id)).map((id) => ({ id, name: readName(id), mic: readMic(id) }));
  };

  const read = (): RoomSnapshot => {
    const active = ended === null && broken === null;
    const others = active ? readOthers() : [];
    const peers = active && room ? Object.values(room.getPeers()) : [];
    const now = Date.now();
    const relayOpen = active && room !== null && hasOpenRelay();
    if (relayOpen) {
      lastRelayAt = now;
      relayFailed = false;
    }
    for (const [peerId, at] of blocked) if (now - at > BLOCKED_MEMORY_MS) blocked.delete(peerId);
    return {
      ...deriveStatus({
        ended,
        broken,
        otherCount: others.length,
        blockedCount: blocked.size,
        online: navigator.onLine,
        relayOpen,
        relayFailed,
        msWithoutRelay: now - lastRelayAt,
      }),
      selfName,
      others,
      someoneBlocked: active && blocked.size > 0,
      openInAnotherTab: selfId !== null && peers.some((peer) => peer.userId === selfId),
    };
  };

  let snapshot = read();

  const tellListeners = () => {
    for (const listener of [...listeners]) listener();
  };

  /** Sends my microphone to every connected tab that does not have it yet, but never to my own. */
  const sendStream = () => {
    if (!room || !outgoing || leaving || selfId === null) return;
    const stream = outgoing;
    for (const [peerId, { userId }] of Object.entries(room.getPeers())) {
      if (userId === selfId || sentTo.has(peerId)) continue;
      sentTo.add(peerId);
      room.addStream(stream, { target: peerId }).catch(() => {
        // Tried again at the next refresh, if the person is still here.
        if (outgoing === stream) sentTo.delete(peerId);
      });
    }
  };

  const refresh = () => {
    sendStream();
    const next = read();
    // React compares snapshots by identity, so an unchanged one must stay the same object.
    if (JSON.stringify(next) === JSON.stringify(snapshot)) return;
    snapshot = next;
    tellListeners();
  };

  const stop = () => {
    for (const cleanup of cleanups.splice(0)) cleanup();
  };

  const closeRoom = (): Promise<void> => {
    if (leaving) return leaving;
    stop();
    streams.clear();
    sentTo.clear();
    outgoing = null;
    const done = room ? room.leave().catch(() => {}) : Promise.resolve();
    leaving = done;
    previousLeave = Promise.all([previousLeave, done]);
    return done;
  };

  const fail = (reason: NonNullable<RoomFacts['broken']>) => {
    if (ended || broken) return;
    broken = reason;
    void closeRoom();
    refresh();
  };

  const start = () => {
    if (ended || broken) return;
    try {
      const joined = joinRoom({ appId: APP_ID, maxUsers: MAX_PEOPLE, identity: 'local' }, code);
      room = joined;

      // Set before anyone can connect, so the name arrives with the person.
      const profile = joined.makeUserState<Profile>('profile', null, {
        maxBytes: 512,
        validate: (next) => next !== null && Object.keys(next).length === 1 && isCleanName(next.name),
      });
      readName = (id) => {
        const value = profile.get(id);
        return value && isCleanName(value.name) ? value.name : null;
      };
      writeName = (next) => {
        // A failed identity also rejects this; onError reports that one.
        profile.set({ name: next }).catch(() => {});
      };
      writeName(selfName);

      const voice = joined.makeUserState<Voice>('voice', null, {
        maxBytes: 64,
        validate: (next) => next !== null && Object.keys(next).length === 1 && isMic(next.mic),
      });
      readMic = (id) => {
        const value = voice.get(id);
        return value && isMic(value.mic) ? value.mic : null;
      };
      writeMic = (next) => {
        voice.set({ mic: next }).catch(() => {});
      };
      writeMic(selfMic);

      cleanups.push(
        profile.onChange(refresh),
        voice.onChange(refresh),
        joined.onUserJoin(refresh),
        joined.onUserLeave(refresh),
        joined.onPeerJoin(({ peerId }) => {
          blocked.delete(peerId);
          refresh();
        }),
        joined.onPeerLeave(({ peerId }) => {
          sentTo.delete(peerId);
          const wasHeard = streams.delete(peerId);
          refresh();
          if (wasHeard) tellListeners();
        }),
        joined.onPeerStream((stream, { peerId, userId }) => {
          // My own other tab would only be an echo of me.
          if (userId === selfId) return;
          streams.set(peerId, { peerId, personId: userId, stream });
          tellListeners();
        }),
        joined.onError((error) => {
          switch (error.code) {
            case 'room-full':
              if (!wasTurnedAway(Object.keys(joined.getPeers()).length)) return;
              ended = 'full';
              void closeRoom();
              break;
            case 'identity-failed':
              fail('setup');
              return;
            case 'relay-failed':
              relayFailed = true;
              break;
            case 'peer-connect-failed':
              blocked.set(error.peerId, Date.now());
              break;
            default:
              return;
          }
          refresh();
        }),
      );

      joined.getSelf().then(
        (self) => {
          selfId = self.userId;
          refresh();
        },
        () => fail('setup'),
      );
    } catch (error) {
      console.error(error);
      fail('setup');
    }
    refresh();
  };

  if (!broken) {
    const onOnline = () => {
      lastRelayAt = Date.now();
      refresh();
    };
    const poll = setInterval(refresh, POLL_MS);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', refresh);
    cleanups.push(() => {
      clearInterval(poll);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', refresh);
    });
    void previousLeave.then(start);
  }

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    setName: (next) => {
      if (!isCleanName(next)) return;
      selfName = next;
      writeName(next);
      refresh();
    },
    setStream: (next) => {
      if (leaving) return;
      if (outgoing && outgoing !== next) room?.removeStream(outgoing);
      if (outgoing !== next) sentTo.clear();
      outgoing = next;
      sendStream();
    },
    setMic: (next) => {
      selfMic = next;
      if (!leaving) writeMic(next);
    },
    getStreams: () => [...streams.values()].filter(({ personId }) => personId !== selfId),
    leave: () => {
      ended = 'left';
      const done = closeRoom();
      refresh();
      return done;
    },
  };
};
