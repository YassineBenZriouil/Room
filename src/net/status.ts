import type { RoomStatus, UnavailableReason } from './types';

/** How long "Connecting" may last without any relay. */
export const RELAY_TIMEOUT_MS = 15_000;

export interface RoomFacts {
  /** How the stay ended, if it did. */
  ended: 'left' | 'full' | null;
  /** The room could not be set up at all. */
  broken: 'insecure' | 'setup' | 'files' | null;
  /** People I have a working connection to. */
  otherCount: number;
  /** People whose connection dropped a moment ago. */
  heldCount: number;
  blockedCount: number;
  online: boolean;
  relayOpen: boolean;
  relayFailed: boolean;
  msWithoutRelay: number;
}

export interface DerivedStatus {
  status: RoomStatus;
  reason: UnavailableReason | null;
}

const unavailable = (reason: UnavailableReason): DerivedStatus => ({ status: 'unavailable', reason });
const plain = (status: RoomStatus): DerivedStatus => ({ status, reason: null });

/** The state table in docs/PLAN.md, in order of precedence. */
export function deriveStatus(facts: RoomFacts): DerivedStatus {
  if (facts.ended) return plain(facts.ended);
  if (facts.broken) return unavailable(facts.broken);
  // Relays only introduce people, so losing them does not matter to people already connected.
  if (facts.otherCount > 0) return plain('connected');
  if (facts.heldCount > 0) return { status: 'reconnecting', reason: facts.online ? null : 'offline' };
  if (!facts.online) return unavailable('offline');
  if (facts.relayOpen) return plain(facts.blockedCount > 0 ? 'blocked' : 'waiting');
  if (facts.relayFailed) return unavailable('relays');
  if (facts.msWithoutRelay >= RELAY_TIMEOUT_MS) return unavailable('timeout');
  return plain('joining');
}

/** This stay has ended and does not heal by itself, so the microphone and the screen are let go. */
export const isOver = ({ status, reason }: DerivedStatus): boolean =>
  status === 'left' || status === 'full' || reason === 'setup' || reason === 'insecure' || reason === 'files';

/**
 * A "room full" message counts only when nobody is connected to me. People already inside can
 * receive it too, about a newcomer.
 */
export const wasTurnedAway = (peerCount: number): boolean => peerCount === 0;
