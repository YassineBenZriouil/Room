// A session with no network, for tests. The test plays the part of the other people.
import type { ConnectOptions, RoomSession, RoomSnapshot } from './types';

export interface FakeSession extends RoomSession {
  readonly options: ConnectOptions;
  readonly leaveCalls: () => number;
  update: (change: Partial<RoomSnapshot>) => void;
}

export function createFakeSession(options: ConnectOptions): FakeSession {
  const listeners = new Set<() => void>();
  let leaves = 0;
  let snapshot: RoomSnapshot = {
    status: 'joining',
    reason: null,
    selfName: options.name,
    others: [],
    someoneBlocked: false,
    openInAnotherTab: false,
  };

  const update = (change: Partial<RoomSnapshot>) => {
    snapshot = { ...snapshot, ...change };
    for (const listener of [...listeners]) listener();
  };

  return {
    options,
    leaveCalls: () => leaves,
    update,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    setName: (selfName) => update({ selfName }),
    leave: () => {
      leaves += 1;
      update({ status: 'left', reason: null, others: [], someoneBlocked: false, openInAnotherTab: false });
      return Promise.resolve();
    },
  };
}
