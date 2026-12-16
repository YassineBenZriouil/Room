export type RoomStatus =
  | 'joining'
  | 'waiting'
  | 'connected'
  | 'blocked'
  | 'full'
  | 'unavailable'
  | 'left';

export type UnavailableReason = 'offline' | 'relays' | 'timeout' | 'insecure' | 'setup';

/** 'off' means listening only: no microphone is open. */
export type Mic = 'on' | 'muted' | 'off';

export interface Person {
  /** The person, not the tab: a refresh keeps it. */
  id: string;
  /** Null until a valid name has arrived. */
  name: string | null;
  /** Null until it has arrived. */
  mic: Mic | null;
}

/** Sound from one tab of another person. */
export interface RemoteStream {
  peerId: string;
  personId: string;
  stream: MediaStream;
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
  /** My microphone, sent to everyone here and everyone who joins later. Null stops sending. */
  setStream: (stream: MediaStream | null) => void;
  /** What others are told about my microphone. It does not change the stream itself. */
  setMic: (mic: Mic) => void;
  /** Never includes my own other tabs. Subscribers are told when it changes. */
  getStreams: () => readonly RemoteStream[];
  leave: () => Promise<void>;
}

export interface ConnectOptions {
  code: string;
  name: string;
}

export type Connect = (options: ConnectOptions) => RoomSession;
