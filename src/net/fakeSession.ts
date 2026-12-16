// A session with no network, for tests. The test plays the part of the other people.
import type { TableLink } from '../table';
import type { ConnectOptions, Mic, RemoteStream, RoomSession, RoomSnapshot } from './types';

export interface FakeSession extends RoomSession {
  readonly options: ConnectOptions;
  readonly leaveCalls: () => number;
  readonly retryCalls: () => number;
  update: (change: Partial<RoomSnapshot>) => void;
  /** What I am sending and telling others. */
  readonly sent: () => { stream: MediaStream | null; mic: Mic };
  readonly replaced: () => readonly [MediaStreamTrack, MediaStreamTrack][];
  receive: (streams: readonly RemoteStream[]) => void;
  openTable: (link: TableLink) => void;
}

export function createFakeSession(options: ConnectOptions): FakeSession {
  const listeners = new Set<() => void>();
  let leaves = 0;
  let retries = 0;
  let stream: MediaStream | null = null;
  let mic: Mic = 'off';
  const replaced: [MediaStreamTrack, MediaStreamTrack][] = [];
  let streams: readonly RemoteStream[] = [];
  let tableLink: TableLink | null = null;
  let snapshot: RoomSnapshot = {
    status: 'joining',
    reason: null,
    selfName: options.name,
    others: [],
    someoneBlocked: false,
    gaps: [],
    openInAnotherTab: false,
    liveInAnotherTab: false,
    away: null,
  };

  const update = (change: Partial<RoomSnapshot>) => {
    snapshot = { ...snapshot, ...change };
    for (const listener of [...listeners]) listener();
  };

  return {
    options,
    leaveCalls: () => leaves,
    retryCalls: () => retries,
    update,
    sent: () => ({ stream, mic }),
    replaced: () => replaced,
    receive: (next) => {
      streams = next;
      update({});
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    setName: (selfName) => update({ selfName }),
    setStream: (next) => {
      stream = next;
    },
    replaceTrack: (oldTrack, newTrack) => {
      replaced.push([oldTrack, newTrack]);
      return Promise.resolve();
    },
    setMic: (next) => {
      mic = next;
    },
    getStreams: () => streams,
    getTableLink: () => tableLink,
    openTable: (link) => {
      tableLink = link;
      update({});
    },
    retry: () => {
      retries += 1;
    },
    leave: () => {
      leaves += 1;
      streams = [];
      update({ status: 'left', reason: null, others: [], someoneBlocked: false, gaps: [], openInAnotherTab: false, liveInAnotherTab: false, away: null });
      return Promise.resolve();
    },
  };
}
