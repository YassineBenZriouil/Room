import { isCleanName } from '../room/name';
import { keepNewest } from '../room/remember';
import { createPauseWatch, nextAway, type Away } from './away';
import { correctClock } from './clock';
import { findGaps, findSurplus, isGroupReport, type GroupReport, type Reach } from './group';
import { createRoster, type Present } from './hold';
import { loadIdentity } from './identity';
import { createRateLimit, MAX_ANY_BYTES, MAX_NEWS_BYTES, MAX_PEOPLE, MAX_TABS } from './limits';
import { micOfPerson } from './mic';
import { createQualityTracker, readStats, worst, type Sample } from './quality';
import { createRetry } from './retry';
import { deriveStatus, wasTurnedAway, type RoomFacts } from './status';
import { isQuiet, steadyConnection } from './steady';
import { openTableChannel, type TableChannel } from './tableLink';
import type { LinkPerson, TableLink } from '../table';
import { readTurnConfig } from './turn';
import type { Connect, Gap, Mic, Person, Quality, RemoteStream, RoomSnapshot } from './types';

/**
 * Never change this after release: versions with different IDs cannot meet. It also decides which
 * 5 of Trystero's 30 default relays are used; this suffix picks five that were tested and worked.
 */
export const APP_ID = 'room-3b8edaa738cf';

// Relay sockets have no "open" event we can listen to, so their state is read on a timer.
const POLL_MS = 500;
// Trystero retries a blocked person and reports again if it fails again. If no report comes for
// this long, the person has probably gone, so the message should go too.
const BLOCKED_MEMORY_MS = 90_000;

const MEASURE_MS = 3_000;
// Trystero's ping never gives up by itself.
const PING_TIMEOUT_MS = 4_000;
const TELL_TIMEOUT_MS = 5_000;
// A goodbye to someone who cannot be reached must not keep me from leaving.
const GOODBYE_TIMEOUT_MS = 300;
// Lists from different people arrive at different moments, so nothing is decided on a short glimpse.
const SURPLUS_SETTLE_MS = 3_000;
const GAP_SETTLE_MS = 10_000;
// Two refreshes for other people's messages are at least this far apart.
const REFRESH_GAP_MS = 50;
const MAX_KNOWN = 200;

type Profile = { name: string };
type Voice = { mic: Mic };
type Trystero = typeof import('trystero');
type Room = ReturnType<Trystero['joinRoom']>;

// Trystero is most of the code, and the first screens do not need it.
let trystero: Trystero | null = null;
const loadTrystero = async (): Promise<Trystero> => (trystero ??= await import('trystero'));
/** Starts the download early, so that joining does not wait for it. */
export const warmUp = (): void => void loadTrystero().catch(() => {});

// Trystero throws if a room is opened while it is still open, so each join waits for the
// leave() before it.
let previousLeave: Promise<unknown> = Promise.resolve();

const hasOpenRelay = () =>
  Object.values(trystero?.getRelaySockets() ?? {}).some((socket) => socket.readyState === WebSocket.OPEN);

const isMic = (value: unknown): value is Mic => value === 'on' || value === 'muted' || value === 'off';
const isVoice = (value: unknown): value is Voice =>
  typeof value === 'object' && value !== null && Object.keys(value).length === 1 && 'mic' in value && isMic(value.mic);

/** Opens every relay connection again, which also announces me again. Calls are not touched. */
const reopenRelays = () => {
  trystero?.setRelayConnectivity('offline');
  trystero?.setRelayConnectivity('auto');
};

/** Ends a dead connection now. Closing fires no event by itself, so Trystero also has to be told. */
const giveUp = (connection: RTCPeerConnection) => {
  connection.close();
  connection.dispatchEvent(new Event('iceconnectionstatechange'));
};

const turnConfig = readTurnConfig(import.meta.env.VITE_TURN_CONFIG as string | undefined);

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
  const roster = createRoster(MAX_PEOPLE - 1);
  // Tabs that were connected before. If one fails to come back, its network is not the reason.
  const known = new Set<string>();
  const goodbyes = new Set<string>();
  // What each tab of another person last said about who reaches whom.
  const reports = new Map<string, GroupReport>();
  const toldReport = new Map<string, string>();
  const gapsSince = new Map<string, number>();
  const retry = createRetry();
  let pauses = createPauseWatch();
  let away: Away | null = null;
  let awaySince = 0;
  let surplusSince: number | null = null;
  let tellReport: (peerId: string, report: GroupReport) => Promise<unknown> = () => Promise.resolve();
  let sayGoodbye: () => Promise<unknown> = () => Promise.resolve();

  let room: Room | null = null;
  let tableChannel: TableChannel | null = null;
  let tableLink: TableLink | null = null;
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
  let selfTab: string | null = null;
  let ended: RoomFacts['ended'] = null;
  let broken: RoomFacts['broken'] = window.isSecureContext === false ? 'insecure' : null;
  let relayFailed = false;
  let lastRelayAt = Date.now();
  let leaving: Promise<void> | null = null;

  const isPeerQuiet = (peerId: string) => isQuiet(room?.getPeers()[peerId]?.connection ?? null);

  const readPresent = (): Present[] =>
    Object.entries(room?.getUsers() ?? {}).map(([id, { peerIds }]) => ({
      id,
      name: readName(id),
      quiet: peerIds.every(isPeerQuiet),
    }));

  const readOthers = (now: number): Person[] => {
    const users = room?.getUsers() ?? {};
    return roster.update(readPresent(), now).map(({ id, name, since }) => {
      const tabs = users[id]?.peerIds ?? [];
      if (since !== null) return { id, name, connection: 'reconnecting', mic: null, quality: null };
      return {
        id,
        name,
        connection: 'connected',
        mic: micOfPerson(tabs.map((peerId) => mics.get(peerId) ?? null)),
        quality: worst(tabs.flatMap((peerId) => qualities.get(peerId) ?? [])),
      };
    });
  };

  /** Who reaches whom: my own list, and what the people I reach say about themselves and others. */
  const readReach = (): Reach => {
    if (!room || selfId === null) return {};
    const users = room.getUsers();
    const mine = readPresent().flatMap(({ id, quiet }) => (quiet ? [] : [id]));
    const reach: Record<string, readonly string[]> = { [selfId]: mine };
    const messages = mine.flatMap((id) =>
      (users[id]?.peerIds ?? []).flatMap((peerId) => {
        const said = reports.get(peerId)?.reach;
        return said ? [{ id, said }] : [];
      }),
    );
    for (const { id, said } of messages) {
      reach[id] = [...new Set([...(reach[id] ?? []), ...(said[id] ?? [])])];
    }
    // About people I do not reach myself, I only have the word of others.
    for (const { said } of messages) {
      for (const [id, ids] of Object.entries(said)) reach[id] ??= ids;
    }
    return reach;
  };

  /** Their own word first, then what others say. */
  const nameOf = (id: string): string | null =>
    readName(id) ?? [...reports.values()].find(({ names }) => Object.hasOwn(names, id))?.names[id] ?? null;

  /** Gaps that have lasted. Someone I am waiting for is already shown as reconnecting. */
  const readGaps = (others: readonly Person[], now: number): Gap[] =>
    [...gapsSince].flatMap(([key, since]) => {
      const pair = key.split(',');
      const rest = pair.filter((id) => id !== selfId);
      const waiting = others.some(({ id, connection }) => connection === 'reconnecting' && rest.includes(id));
      if (waiting || now - since < GAP_SETTLE_MS) return [];
      return [{ you: rest.length < pair.length, names: rest.map(nameOf) }];
    });

  const setAway = (next: Away | null) => {
    away = next;
    awaySince = Date.now();
  };

  const read = (): RoomSnapshot => {
    const active = ended === null && broken === null;
    const now = Date.now();
    const others = active ? readOthers(now) : [];
    const reached = others.filter(({ connection }) => connection === 'connected').length;
    const gaps = active ? readGaps(others, now) : [];
    const myTabs =
      active && room && selfId !== null
        ? Object.entries(room.getPeers()).flatMap(([peerId, { userId }]) => (userId === selfId ? [peerId] : []))
        : [];
    const relayOpen = active && room !== null && hasOpenRelay();
    if (relayOpen) {
      lastRelayAt = now;
      relayFailed = false;
    }
    const nowAway = active ? nextAway(away, awaySince, reached, now) : null;
    if (nowAway !== away) setAway(nowAway);
    for (const [peerId, at] of blocked) if (now - at > BLOCKED_MEMORY_MS) blocked.delete(peerId);
    return {
      ...deriveStatus({
        ended,
        broken,
        otherCount: reached,
        heldCount: others.length - reached,
        blockedCount: blocked.size,
        online: navigator.onLine,
        relayOpen,
        relayFailed,
        msWithoutRelay: now - lastRelayAt,
      }),
      selfName,
      others,
      // When the room is full, it was someone who was turned away.
      someoneBlocked: active && blocked.size > 0 && reached < MAX_PEOPLE - 1 && !gaps.some(({ you }) => you),
      gaps,
      openInAnotherTab: myTabs.length > 0,
      liveInAnotherTab: myTabs.some((peerId) => mics.get(peerId) === 'on'),
      away,
    };
  };

  let snapshot = read();

  /** Everyone for the game table, me included, with the tabs that can be reached. */
  const readTablePeople = (): LinkPerson[] => {
    const peers = Object.entries(room?.getPeers() ?? {}).filter(([peerId]) => !isPeerQuiet(peerId));
    const tabsOf = (id: string | null) => peers.flatMap(([peerId, { userId }]) => (userId === id ? [peerId] : []));
    const others = snapshot.others.map(({ id, name, connection }) => {
      const tabs = tabsOf(id);
      return { id, name, tabs, here: connection === 'connected' && tabs.length > 0 };
    });
    if (selfId === null || selfTab === null) return others;
    return [{ id: selfId, name: selfName, tabs: [selfTab, ...tabsOf(selfId)], here: true }, ...others];
  };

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

  /** Tells the people I reach who reaches whom, when that changes. Own tabs need no telling. */
  const tellGroup = (reach: Reach) => {
    if (!room || leaving || selfId === null) return;
    const direct = reach[selfId] ?? [];
    const report: GroupReport = {
      reach: Object.fromEntries([selfId, ...direct].flatMap((id) => (reach[id] ? [[id, reach[id]]] : []))),
      names: Object.fromEntries(
        direct.flatMap((id) => {
          const name = readName(id);
          return name === null ? [] : [[id, name]];
        }),
      ),
    };
    const text = JSON.stringify(report);
    for (const [peerId, { userId }] of Object.entries(room.getPeers())) {
      if (userId === selfId || toldReport.get(peerId) === text) continue;
      toldReport.set(peerId, text);
      tellReport(peerId, report).catch(() => {
        if (toldReport.get(peerId) === text) toldReport.delete(peerId);
      });
    }
  };

  /** Finds missing connections and one person too many, once they have lasted. */
  const checkGroup = () => {
    if (!room || leaving || selfId === null) return;
    const now = Date.now();
    const reach = readReach();
    tellGroup(reach);

    const found = new Set(findGaps(selfId, reach).map((pair) => pair.join()));
    for (const key of gapsSince.keys()) if (!found.has(key)) gapsSince.delete(key);
    for (const key of found) if (!gapsSince.has(key)) gapsSince.set(key, now);
    const mine = [...found].some((key) => key.split(',').includes(selfId ?? ''));
    // Everyone I was with is gone, so it may be me they cannot find.
    const isAlone = Object.keys(room.getPeers()).length === 0 && snapshot.others.length > 0;
    if (retry.due((mine || isAlone) && navigator.onLine, now)) reopenRelays();

    if (!findSurplus(reach, MAX_PEOPLE).includes(selfId)) surplusSince = null;
    else if (now - (surplusSince ??= now) >= SURPLUS_SETTLE_MS) {
      ended = 'full';
      void closeRoom();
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

  /** The page was stopped in the background, so nothing it believes about its connections is sure. */
  const comeBack = async () => {
    if (!room || leaving) return;
    const current = room;
    // The sockets can look open long after the system has closed them, so they are opened again.
    lastRelayAt = Date.now();
    relayFailed = false;
    const peers = Object.entries(current.getPeers()).filter(([, { userId }]) => userId !== selfId);
    const wasAlone = snapshot.others.length === 0;
    if (wasAlone || peers.length > 0) reopenRelays();
    if (wasAlone) return;
    setAway('checking');
    const answers = await Promise.all(
      peers.map(async ([peerId, { connection }]) => {
        const answer = await ping(current, peerId);
        // The browser would notice this itself, but only after up to 18 seconds.
        if (answer === Infinity && connection && !leaving) giveUp(connection);
        return answer !== null && answer !== Infinity;
      }),
    );
    if (leaving) return;
    if (answers.length > 0 && answers.every(Boolean)) setAway(null);
    else {
      setAway('rejoining');
      // People do not answer someone they still seem to be connected to, so this has to come last.
      if (navigator.onLine) reopenRelays();
    }
    refresh();
  };

  const refresh = () => {
    if (pauses.isBack(document.visibilityState === 'visible', Date.now())) void comeBack();
    tellMic();
    sendStream();
    checkGroup();
    const next = read();
    // React compares snapshots by identity, so an unchanged one must stay the same object.
    const changed = JSON.stringify(next) !== JSON.stringify(snapshot);
    if (changed) snapshot = next;
    tableChannel?.peopleChanged();
    if (changed) tellListeners();
  };

  let soon: ReturnType<typeof setTimeout> | undefined;
  let refreshedAt = -Infinity;
  /** For messages from other people: many at once cost one refresh. */
  const refreshSoon = () => {
    if (soon !== undefined || leaving) return;
    const wait = refreshedAt + REFRESH_GAP_MS - performance.now();
    const go = () => {
      soon = undefined;
      refreshedAt = performance.now();
      refresh();
    };
    if (wait > 0) soon = setTimeout(go, wait);
    else go();
  };

  const stop = () => {
    clearTimeout(soon);
    for (const cleanup of cleanups.splice(0)) cleanup();
  };

  const closeRoom = (): Promise<void> => {
    if (leaving) return leaving;
    stop();
    tableChannel?.close();
    streams.clear();
    sentTo.clear();
    mics.clear();
    told.clear();
    trackers.clear();
    qualities.clear();
    outgoing = null;
    reports.clear();
    toldReport.clear();
    gapsSince.clear();
    const current = room;
    const goodbye = current && Object.keys(current.getPeers()).length > 0 ? sayGoodbye() : null;
    const close = () => current?.leave().catch(() => {}) ?? Promise.resolve();
    const done = goodbye ? goodbye.then(close) : close();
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

  const start = async () => {
    if (ended || broken) return;
    let net: Trystero;
    try {
      [net] = await Promise.all([loadTrystero(), correctClock()]);
    } catch {
      fail('files');
      return;
    }
    if (ended || broken) return;
    // The clock may have moved, and the wait for a relay starts now.
    pauses = createPauseWatch();
    lastRelayAt = Date.now();
    try {
      const steady = steadyConnection();
      const joined = net.joinRoom(
        {
          appId: APP_ID,
          maxUsers: MAX_PEOPLE,
          identity: ({ roomId }) => loadIdentity(net, roomId),
          maxReceiveBytes: MAX_ANY_BYTES,
          ...(steady && { rtcPolyfill: steady }),
          ...(turnConfig.length > 0 && { turnConfig }),
        },
        code,
      );
      room = joined;
      const channel = openTableChannel(joined);
      tableChannel = channel;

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

      const group = joined.makeAction<GroupReport>('group');
      tellReport = (peerId, report) => group.send(report, { target: peerId });

      const goodbye = joined.makeAction<boolean>('goodbye');
      sayGoodbye = () =>
        Promise.race([
          goodbye.send(true).catch(() => {}),
          new Promise((resolve) => setTimeout(resolve, GOODBYE_TIMEOUT_MS)),
        ]);

      // They are only sent when something changed.
      const rate = createRateLimit(5, 20);
      const fits = ({ peerId, byteLength }: { peerId: string; byteLength: number }) =>
        byteLength <= MAX_NEWS_BYTES && rate.allow(peerId, Date.now());

      cleanups.push(
        voice.onReceive(fits),
        group.onReceive(fits),
        goodbye.onReceive(fits),
        profile.onChange(refreshSoon),
        voice.onRequest((value, { peerId }) => {
          if (!isVoice(value)) return false;
          mics.set(peerId, value.mic);
          refreshSoon();
          return true;
        }),
        group.onMessage((report: unknown, { peerId }) => {
          if (!isGroupReport(report)) return;
          reports.set(peerId, report);
          refreshSoon();
        }),
        // Trystero's own leave follows at once, but a refresh sends that one too.
        goodbye.onMessage((_, { peerId }) => {
          goodbyes.add(peerId);
        }),
        joined.onUserJoin(refresh),
        joined.onUserLeave(refresh),
        joined.onPeerJoin(({ peerId, userId }) => {
          blocked.delete(peerId);
          known.add(peerId);
          keepNewest(known, MAX_KNOWN);
          if (userId !== selfId && (joined.getUsers()[userId]?.peerIds.length ?? 0) > MAX_TABS) {
            const connection = joined.getPeers()[peerId]?.connection;
            if (connection) giveUp(connection);
            return;
          }
          refresh();
        }),
        joined.onPeerLeave(({ peerId, userId }) => {
          if (goodbyes.delete(peerId) && !(userId in joined.getUsers())) roster.forget(userId);
          rate.forget(peerId);
          reports.delete(peerId);
          toldReport.delete(peerId);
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
              if (!known.has(error.peerId)) blocked.set(error.peerId, Date.now());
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
          selfTab = self.peerId;
          refresh();
          if (leaving) return;
          tableLink = channel.link({ person: self.userId, tab: self.peerId }, readTablePeople);
          tellListeners();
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
    document.addEventListener('visibilitychange', refresh);
    cleanups.push(() => {
      clearInterval(poll);
      clearInterval(measurer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', refresh);
      document.removeEventListener('visibilitychange', refresh);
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
    getTableLink: () => tableLink,
    retry: () => {
      if (ended || broken || !navigator.onLine) return;
      relayFailed = false;
      lastRelayAt = Date.now();
      reopenRelays();
      refresh();
    },
    leave: () => {
      ended = 'left';
      const done = closeRoom();
      refresh();
      return done;
    },
  };
};
