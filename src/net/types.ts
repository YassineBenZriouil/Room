import type { TableLink } from '../table';
import type { Away } from './away';

export type RoomStatus =
  | 'joining'
  | 'waiting'
  | 'connected'
  | 'reconnecting'
  | 'blocked'
  | 'full'
  | 'unavailable'
  | 'left';

export type UnavailableReason = 'offline' | 'relays' | 'timeout' | 'insecure' | 'setup' | 'files';

/** 'off' means listening only: no microphone is open. */
export type Mic = 'on' | 'muted' | 'off';

export type Quality = 'good' | 'fair' | 'weak';

/** 'reconnecting' means their connection dropped and their place in the list is held for HOLD_MS. */
export type Connection = 'connected' | 'reconnecting';

export interface Person {
  /** The person, not the tab: a refresh keeps it. */
  id: string;
  /** Null until a valid name has arrived. */
  name: string | null;
  connection: Connection;
  /** All their tabs together. Null until every tab has told its state, unless one is on. */
  mic: Mic | null;
  /** The connection between us. Null until it has been measured. */
  quality: Quality | null;
}

/** Two people in the room with no connection to each other. Their names, null when not known. */
export interface Gap {
  /** Set when one of the two is me. */
  you: boolean;
  /** One name when one of the two is me, otherwise both. */
  names: readonly (string | null)[];
}

/** Sound from one tab of another person. */
export interface RemoteStream {
  peerId: string;
  personId: string;
  stream: MediaStream;
}

export interface RoomSnapshot {
  status: RoomStatus;
  /** Set when status is 'unavailable', and 'offline' may also come with 'reconnecting'. */
  reason: UnavailableReason | null;
  selfName: string;
  /** Also people who are reconnecting. Their place in the list stays the same. */
  others: readonly Person[];
  /** Someone was found, but the direct connection to them failed. */
  someoneBlocked: boolean;
  /** Parts of the group that have stayed without a connection for a while. */
  gaps: readonly Gap[];
  openInAnotherTab: boolean;
  /** Another tab of mine is sending sound, whatever this tab does. */
  liveInAnotherTab: boolean;
  /** Set for a short time after this page was stopped in the background, if it was in a call. */
  away: Away | null;
}

/** One stay in one room. After leave() it is finished; joining again needs a new session. */
export interface RoomSession {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => RoomSnapshot;
  setName: (name: string) => void;
  /** My microphone, sent to everyone here and everyone who joins later. Null stops sending. */
  setStream: (stream: MediaStream | null) => void;
  /**
   * Swaps the microphone without a new connection. The stream given to setStream must already hold
   * the new track, so that people who join later receive it too.
   */
  replaceTrack: (oldTrack: MediaStreamTrack, newTrack: MediaStreamTrack) => Promise<void>;
  /** What others are told about my microphone. It does not change the stream itself. */
  setMic: (mic: Mic) => void;
  /** Never includes my own other tabs. Subscribers are told when it changes. */
  getStreams: () => readonly RemoteStream[];
  /** The network side of the game table. Null until it is ready; subscribers are told. */
  getTableLink: () => TableLink | null;
  /** Looks for the relays again at once. It also happens by itself, with growing waits. */
  retry: () => void;
  leave: () => Promise<void>;
}

export interface ConnectOptions {
  code: string;
  name: string;
}

export type Connect = (options: ConnectOptions) => RoomSession;
