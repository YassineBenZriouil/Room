import { isBoolean, isFields, isListOf } from './check';
import type { GameInfo, GameResult, Outcome, PlayerId, Refusal } from './types';

/** Everything else in a state refers to players by seat: their position in `players`. */
export type Seats = {
  readonly players: readonly PlayerId[];
  /** By seat: who has left for good. */
  readonly left: readonly boolean[];
};

const MAX_ID_LENGTH = 128;

const isPlayerId = (value: unknown): value is PlayerId =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH;

function isPlayerList(value: unknown, info: GameInfo): value is readonly PlayerId[] {
  return (
    Array.isArray(value) &&
    value.length >= info.minPlayers &&
    value.length <= info.maxPlayers &&
    isListOf(value, value.length, isPlayerId) &&
    new Set(value).size === value.length
  );
}

export function takeSeats(players: readonly PlayerId[], info: GameInfo): Seats {
  if (!isPlayerList(players, info)) {
    throw new RangeError(`${info.name} needs ${info.minPlayers} to ${info.maxPlayers} different players.`);
  }
  return { players: [...players], left: players.map(() => false) };
}

export function hasSeats(value: unknown, info: GameInfo): value is Seats & Readonly<Record<string, unknown>> {
  return isFields(value) && isPlayerList(value.players, info) && isListOf(value.left, value.players.length, isBoolean);
}

/** The player's seat, or -1 if they are not seated or have left. */
export function seatOf(state: Seats, player: unknown): number {
  const seat = state.players.findIndex((id) => id === player);
  return state.left[seat] === false ? seat : -1;
}

export const activeSeats = (state: Seats): number[] =>
  state.players.map((_, seat) => seat).filter((seat) => state.left[seat] === false);

/** With one player left, there is nobody to play against. */
export const isDeserted = (state: Seats): boolean => activeSeats(state).length < 2;

export const withoutSeat = <S extends Seats>(state: S, seat: number): S => ({
  ...state,
  left: state.left.with(seat, true),
});

/** The next player still in the game. Comes back to `seat` itself if nobody else is. */
export function seatAfter(state: Seats, seat: number): number {
  const count = state.players.length;
  for (let step = 1; step < count; step++) {
    const next = (seat + step) % count;
    if (state.left[next] === false) return next;
  }
  return seat;
}

export const accept = <S>(state: S): Outcome<S> => ({ ok: true, state });
export const refuse = (reason: Refusal): Outcome<never> => ({ ok: false, reason });

/** The result of a finished game with points. People who left keep their score but cannot win. */
export function rankByScore(state: Seats & { readonly scores: readonly number[] }): GameResult {
  const active = activeSeats(state);
  const deserted = isDeserted(state);
  const best = Math.max(...active.map((seat) => state.scores[seat] ?? 0));
  const winners = deserted ? active : best > 0 ? active.filter((seat) => state.scores[seat] === best) : [];
  return {
    winners: winners.map((seat) => state.players[seat]!),
    reason: deserted ? 'left' : 'finished',
    scores: state.players.map((player, seat) => ({ player, score: state.scores[seat] ?? 0 })),
  };
}
