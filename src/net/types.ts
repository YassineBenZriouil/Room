export type RoomStatus =
  | 'joining'
  | 'waiting'
  | 'connected'
  | 'blocked'
  | 'full'
  | 'unavailable'
  | 'left';

export type UnavailableReason = 'offline' | 'relays' | 'timeout' | 'insecure' | 'setup';

export interface Person {
  /** The person, not the tab: a refresh keeps it. */
  id: string;
  /** Null until a valid name has arrived. */
  name: string | null;
}

export interface RoomSnapshot {
  status: RoomStatus;
  /** Set only when status is 'unavailable'. */
  reason: UnavailableReason | null;
  selfName: string;
  others: readonly Person[];
  /** Someone was found, but the direct connection to them failed. */
  someoneBlocked: boolean;
  openInAnotherTab: boolean;
}

/** One stay in one room. After leave() it is finished; joining again needs a new session. */
export interface RoomSession {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => RoomSnapshot;
  setName: (name: string) => void;
  leave: () => Promise<void>;
}

export interface ConnectOptions {
  code: string;
  name: string;
}

export type Connect = (options: ConnectOptions) => RoomSession;
