import { getRelaySockets, joinRoom } from 'trystero';
import { isCleanName } from '../room/name';
import { micOfPerson } from './mic';
import { createQualityTracker, readStats, worst, type Sample } from './quality';
import { deriveStatus, wasTurnedAway, type RoomFacts } from './status';
import type { Connect, Mic, Person, Quality, RemoteStream, RoomSnapshot } from './types';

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

const MEASURE_MS = 3_000;
// Trystero's ping never gives up by itself.
const PING_TIMEOUT_MS = 4_000;
const TELL_TIMEOUT_MS = 5_000;

type Profile = { name: string };
type Voice = { mic: Mic };
type Room = ReturnType<typeof joinRoom>;

// Trystero throws if a room is opened while it is still open, so each join waits for the
// leave() before it.
let previousLeave: Promise<unknown> = Promise.resolve();

const hasOpenRelay = () =>
  Object.values(getRelaySockets()).some((socket) => socket.readyState === WebSocket.OPEN);

const isMic = (value: unknown): value is Mic => value === 'on' || value === 'muted' || value === 'off';
const isVoice = (value: unknown): value is Voice =>
  typeof value === 'object' && value !== null && Object.keys(value).length === 1 && 'mic' in value && isMic(value.mic);

/** Infinity when the other side does not answer in time, null when they have just gone. */
const ping = (room: Room, peerId: string): Promise<number | null> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    room.ping(peerId).catch(() => null),
    new Promise<number>((resolve) => {
      timer = setTimeout(() => resolve(Infinity), PING_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
};

const measure = async (room: Room, peerId: string, connection: RTCPeerConnection | null): Promise<Sample> => {
  const [answered, report] = await Promise.all([ping(room, peerId), connection?.getStats().catch(() => null)]);
  const sample = readStats((report ?? new Map()) as unknown as Map<string, Record<string, unknown>>);
  const trips = [answered, sample.rttMs].filter((trip) => trip !== null);
  // The browser keeps its last round trip even when nothing comes back any more.
  return { ...sample, rttMs: answered === Infinity ? Infinity : trips.length > 0 ? Math.min(...trips) : null };
};

export const connectWithTrystero: Connect = ({ code, name }) => {
  const listeners = new Set<() => void>();
  const cleanups: (() => void)[] = [];
  const blocked = new Map<string, number>();
  // First seen first, so that a refresh does not move a person in the list.
  const order: string[] = [];

  let room: Room | null = null;
  let readName: (id: string) => string | null = () => null;
  let writeName: (next: string) => void = () => {};
  // Sound is sent per tab, so the microphone state is too: one entry per tab, never per person.
  const mics = new Map<string, Mic>();
  const told = new Map<string, Voice>();
  let tell: (peerId: string, voice: Voice) => Promise<unknown> = () => Promise.resolve();
  const trackers = new Map<string, ReturnType<typeof createQualityTracker>>();
  const qualities = new Map<string, Quality>();
  let measuring = false;
  // One stream per tab of another person.
  const streams = new Map<string, RemoteStream>();
  let outgoing: MediaStream | null = null;
  const sentTo = new Set<string>();
  let selfName = name;
  let selfVoice: Voice = { mic: 'off' };
  let selfId: string | null = null;
  let ended: RoomFacts['ended'] = null;
  let broken: RoomFacts['broken'] = window.isSecureContext === false ? 'insecure' : null;
  let relayFailed = false;
  let lastRelayAt = Date.now();
  let leaving: Promise<void> | null = null;

  const readOthers = (): Person[] => {
    const users = room?.getUsers() ?? {};
    const ids = Object.keys(users);
    for (const id of ids) if (!order.includes(id)) order.push(id);
    return order
      .filter((id) => ids.includes(id))
      .map((id) => {
        const tabs = users[id]?.peerIds ?? [];
        return {
          id,
          name: readName(id),
          mic: micOfPerson(tabs.map((peerId) => mics.get(peerId) ?? null)),
          quality: worst(tabs.flatMap((peerId) => qualities.get(peerId) ?? [])),
        };
      });
  };

  const read = (): RoomSnapshot => {
    const active = ended === null && broken === null;
    const others = active ? readOthers() : [];
    const myTabs =
      active && room && selfId !== null
        ? Object.entries(room.getPeers()).flatMap(([peerId, { userId }]) => (userId === selfId ? [peerId] : []))
        : [];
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
      openInAnotherTab: myTabs.length > 0,
      liveInAnotherTab: myTabs.some((peerId) => mics.get(peerId) === 'on'),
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

  /** Tells every connected tab, my own too, until each has confirmed the current state. */
  const tellMic = () => {
    if (!room || leaving) return;
    const voice = selfVoice;
    for (const peerId of Object.keys(room.getPeers())) {
      if (told.get(peerId) === voice) continue;
      told.set(peerId, voice);
      tell(peerId, voice).catch(() => {
        // Tried again at the next refresh, if the person is still here.
        if (told.get(peerId) === voice) told.delete(peerId);
      });
    }
  };

  const measureAll = async () => {
    if (measuring || !room || leaving) return;
    measuring = true;
    const current = room;
    await Promise.all(
      Object.entries(current.getPeers()).map(async ([peerId, { userId, connection }]) => {
        if (userId === selfId) return;
        const sample = await measure(current, peerId, connection);
        if (leaving || !(peerId in current.getPeers())) return;
        const track = trackers.get(peerId) ?? createQualityTracker();
        trackers.set(peerId, track);
        const quality = track(sample);
        if (quality) qualities.set(peerId, quality);
      }),
    ).catch(() => {});
    measuring = false;
    if (!leaving) refresh();
  };

  const refresh = () => {
    tellMic();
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
    mics.clear();
    told.clear();
    trackers.clear();
    qualities.clear();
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

      // A request, because its answer confirms that the other tab knows the state.
      const voice = joined.makeAction<Voice, boolean>('mic', { kind: 'request' });
      tell = (peerId, value) => voice.request(value, { target: peerId, timeoutMs: TELL_TIMEOUT_MS });

      cleanups.push(
        profile.onChange(refresh),
        voice.onRequest((value, { peerId }) => {
          if (!isVoice(value)) return false;
          mics.set(peerId, value.mic);
          refresh();
          return true;
        }),
        joined.onUserJoin(refresh),
        joined.onUserLeave(refresh),
        joined.onPeerJoin(({ peerId }) => {
          blocked.delete(peerId);
          refresh();
        }),
        joined.onPeerLeave(({ peerId }) => {
          sentTo.delete(peerId);
          mics.delete(peerId);
          told.delete(peerId);
          trackers.delete(peerId);
          qualities.delete(peerId);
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
    const measurer = setInterval(() => void measureAll(), MEASURE_MS);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', refresh);
    cleanups.push(() => {
      clearInterval(poll);
      clearInterval(measurer);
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
    replaceTrack: async (oldTrack, newTrack) => {
      const stream = outgoing;
      if (!room || !stream || leaving) return;
      const current = room;
      await Promise.all(
        [...sentTo].map(async (peerId) => {
          try {
            await current.replaceTrack(oldTrack, newTrack, { target: peerId });
          } catch {
            // Send it again from the start at the next refresh, if the person is still here.
            if (leaving || outgoing !== stream || !sentTo.has(peerId)) return;
            current.removeStream(stream, { target: peerId });
            sentTo.delete(peerId);
          }
        }),
      );
    },
    setMic: (mic) => {
      if (mic === selfVoice.mic) return;
      selfVoice = { mic };
      tellMic();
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
