import { isGameId, type Game, type GameId, type Json, type PlayerId } from '../games';
import { isFields, isWhole } from '../games/check';
import { activeSeats, type Seats } from '../games/seats';
import type { Sender, Shared } from './link';

/** Trystero's default limit for one shared value, in bytes of JSON. */
export const MAX_SHARED_BYTES = 16_384;
const MAX_ID_LENGTH = 128;
const MAX_SEATS = 8;
const MAX_TIMER_MS = 3_600_000;

/** People are taking seats. The order of the seats is the order of play and of handover. */
export type Seating = {
  readonly stage: 'seating';
  /** New for every lobby and every game, so that nothing from an earlier one is mixed in. */
  readonly id: string;
  readonly game: GameId;
  readonly seats: readonly PlayerId[];
};

export type Playing = {
  readonly stage: 'playing';
  readonly id: string;
  readonly game: GameId;
  readonly state: Json;
  /**
   * The running countdown. `left` is the time left when the host wrote this, so it means the same
   * on every clock. Someone who reads it later asks the host for the time left now.
   */
  readonly timer: { readonly id: string; readonly left: number } | null;
  /** By seat: the last move that was applied, so that a new host does not apply it again. */
  readonly done: readonly (Receipt | null)[];
};

export type Receipt = { readonly tab: string; readonly n: number };

export type Table = Seating | Playing;

/** The one shared value. */
export type Envelope = {
  readonly v: 1;
  /** Goes up with every change. */
  readonly move: number;
  /** The only person, and the only tab of theirs, that applies changes now. */
  readonly host: PlayerId;
  readonly tab: string;
  /** Null when nothing is being played. */
  readonly table: Table | null;
};

const isId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH;
const isIdList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.length <= MAX_SEATS && value.every(isId) && new Set(value).size === value.length;
const isReceipt = (value: unknown): value is Receipt | null =>
  value === null || (isFields(value) && isId(value.tab) && isWhole(value.n, 0, Number.MAX_SAFE_INTEGER));
const isTimer = (value: unknown): value is Playing['timer'] =>
  value === null ||
  (isFields(value) && isId(value.id) && typeof value.left === 'number' && value.left >= 0 && value.left <= MAX_TIMER_MS);

function isTable(value: unknown): value is Table {
  if (!isFields(value) || !isId(value.id) || !isGameId(value.game)) return false;
  if (value.stage === 'seating') return isIdList(value.seats) && value.seats.length > 0;
  return (
    value.stage === 'playing' &&
    isFields(value.state) &&
    isIdList(value.state.players) &&
    Array.isArray(value.state.left) &&
    isTimer(value.timer) &&
    Array.isArray(value.done) &&
    value.done.length === value.state.players.length &&
    value.done.every(isReceipt)
  );
}

/** Checks the shape only. The game's own state is checked by `isSound`, once its rules are loaded. */
export function readEnvelope(value: unknown): Envelope | null {
  if (!isFields(value) || value.v !== 1 || !isWhole(value.move, 0, Number.MAX_SAFE_INTEGER)) return null;
  if (!isId(value.host) || !isId(value.tab)) return null;
  return value.table === null || isTable(value.table) ? (value as Envelope) : null;
}

/** An envelope that its host really wrote, or null. */
export function readShared(shared: Shared | null): Envelope | null {
  const envelope = shared && readEnvelope(shared.value);
  return envelope && envelope.host === shared.writer.person && envelope.tab === shared.writer.tab ? envelope : null;
}

export function isSound(table: Playing, game: Game): boolean {
  return game.isState(table.state) && (game.timer(table.state)?.id ?? null) === (table.timer?.id ?? null);
}

/** Every game's state has these. Only for a state that passed `readEnvelope`. */
export const seatsOf = (table: Playing): Seats => table.state as unknown as Seats;

/** People who still hold a seat, in seat order. */
export const seatedIn = (table: Table): readonly PlayerId[] =>
  table.stage === 'seating' ? table.seats : activeSeats(seatsOf(table)).map((seat) => seatsOf(table).players[seat]!);

/**
 * Whether to take a shared value from this writer. Every browser must run this before it replaces
 * its copy. Only the host writes, and only one of its players may become the host of a game.
 *
 * A new table is taken from anyone: after a missed "stop", it looks the same as an honest one.
 * The host itself puts a game back that an outsider replaced, see `engine.ts`.
 */
export function acceptsShared(next: unknown, prev: unknown, writer: Sender): boolean {
  const envelope = readShared({ value: next, writer });
  if (!envelope) return false;
  const before = readEnvelope(prev);
  const from = before?.table;
  const to = envelope.table;
  if (!before || !from || !to || from.id !== to.id) return true;
  if (from.stage !== to.stage || from.game !== to.game) return false;
  if (envelope.host === before.host) return true;
  // Either side of a broken connection may count the other as gone, so a player who left is still
  // accepted. In a lobby, they may have sat down in a change that never reached this browser.
  return (to.stage === 'seating' ? to.seats : seatsOf(from as Playing).players).includes(envelope.host);
}
