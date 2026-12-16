// What every board gets. Boards only draw the state and report what the person did: they know
// nothing about the network, the host or who is allowed to do what beyond the rules.
import type { GameId, GameResult, Json, PlayerId } from '../games';

export interface BoardProps<S, M = null> {
  readonly state: S;
  /** The person using this browser, or null when they are only watching. */
  readonly me: PlayerId | null;
  readonly nameOf: (player: PlayerId) => string;
  readonly result: GameResult | null;
  /** When the running countdown ends, on this browser's `Date.now()` clock. Null without one. */
  readonly endsAt: number | null;
  /** This browser's private memory for games with secrets, otherwise null. */
  readonly memory: M;
  /** For games without secrets: a move for the host. For games with secrets: an action for `secrets.step`. */
  readonly act: (action: Json) => void;
}

export type { GameId };
