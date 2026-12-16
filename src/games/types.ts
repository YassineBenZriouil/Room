/**
 * The game contract. Rules are pure: no React, network, clock or Math.random.
 *
 * Shared state. Everyone in the room can read it, the host's browser applies every change, and
 * the next host carries on from it. So it is plain JSON, never changed in place, and holds
 * nothing secret.
 *
 * Private information. A secret never enters shared state. It stays in its owner's browser as
 * `memory`, and `game.secrets.step` is the only code that handles it. It can send two things: moves
 * (to the host, so treat them as public) and messages to one person (never shown to the host
 * or anyone else).
 *
 * Time. Rules never read a clock. `timer(state)` names the countdown that should be running, and
 * the host reports its end with a `time-up` event carrying that name.
 *
 * Leaving. The host reports it with a `leave` event once the person's seat is no longer held for
 * them. It is final: that player's later moves are refused, and they cannot win.
 */
export type Json = string | number | boolean | null | readonly Json[] | { readonly [key: string]: Json };

export type PlayerId = string;

export type Refusal =
  /** Not a move of this game at all. */
  | 'malformed'
  /** Not seated in this game, or has left it. */
  | 'not-playing'
  | 'not-your-turn'
  /** A real move that the rules do not allow now, such as a full column or a second answer. */
  | 'not-allowed'
  /** Meant for an earlier turn, or a later one this state has not reached. */
  | 'stale'
  | 'over';

export type Outcome<S> = { readonly ok: true; readonly state: S } | { readonly ok: false; readonly reason: Refusal };

/** Made by the host itself. Never accept one from another person. */
export type GameEvent =
  | { readonly type: 'leave'; readonly player: PlayerId }
  | { readonly type: 'time-up'; readonly timer: string };

export type Timer = {
  /** Different for every countdown in a game. While it stays the same, the countdown keeps running. */
  readonly id: string;
  readonly ms: number;
};

export type GameResult = {
  /** One winner, several for a tie, or none for a draw. */
  readonly winners: readonly PlayerId[];
  /** 'left': the game stopped early because too few players remained. */
  readonly reason: 'finished' | 'left';
  /** In seat order, including players who left. Null for games without points. */
  readonly scores: readonly { readonly player: PlayerId; readonly score: number }[] | null;
};

export type SecretInput =
  /** The shared state changed, or the page has just loaded. */
  | { readonly type: 'state' }
  /** The person using this browser did something, such as typing a guess. */
  | { readonly type: 'act'; readonly action: unknown }
  /** Another person's `messages` entry arrived. `from` must come from the network layer. */
  | { readonly type: 'message'; readonly from: PlayerId; readonly message: unknown };

export type SecretStep = {
  /** Keep this in this browser only, through a refresh, and pass it to the next step. */
  readonly memory: Json;
  /** Send to the host, in order, as moves by `me`. */
  readonly moves: readonly Json[];
  /** Send straight to that person, never through the host. */
  readonly messages: readonly { readonly to: PlayerId; readonly message: Json }[];
};

export interface GameSecrets<S> {
  /**
   * Runs in each player's own browser. Pure: the same inputs give the same output.
   * `memory` is null at the start of a game. `secret` is fresh `crypto` randomness (at least 128
   * bits, as text) made by this browser for this one game, kept with the memory and never sent.
   */
  step(state: S, me: PlayerId, memory: unknown, secret: string, input: SecretInput): SecretStep;
}

export type GameInfo = {
  readonly id: string;
  readonly name: string;
  readonly minPlayers: number;
  readonly maxPlayers: number;
};

// Method syntax is deliberate: it lets a Game<SomeState> be passed around as a plain Game.
export interface Game<S extends Json = Json> extends GameInfo {
  /**
   * Throws a RangeError if the player list is wrong, because that is a bug in the caller.
   * `seed` decides everything random in the shared rules. Use a new one for every game.
   */
  setup(players: readonly PlayerId[], seed: string): S;
  /** For moves from anyone. Checks everything, never throws and never changes `state`. */
  applyMove(state: S, move: unknown, player: PlayerId): Outcome<S>;
  /** For the host's own events. */
  applyEvent(state: S, event: GameEvent): Outcome<S>;
  /** Null while the game is still going. */
  result(state: S): GameResult | null;
  /** The countdown that should be running now, if any. */
  timer(state: S): Timer | null;
  /** Checks a state received from another browser. The rules are safe on anything that passes. */
  isState(value: unknown): value is S;
  /** Null for games where everything is public. */
  readonly secrets: GameSecrets<S> | null;
}
