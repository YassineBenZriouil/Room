import { CATALOG } from '../catalog';
import { isFields, isListOf, isWhole, orNull, wholeIn } from '../check';
import { createRandom } from '../random';
import { accept, hasSeats, isDeserted, rankByScore, refuse, seatAfter, seatOf, takeSeats, withoutSeat, type Seats } from '../seats';
import type { Game } from '../types';

/** Boxes along each side. An odd number of boxes means two players cannot tie. */
export const SIZE = 5;
const ACROSS = SIZE * (SIZE + 1);
export const LINES = ACROSS * 2;
export const BOXES = SIZE * SIZE;

export type DotsState = Seats & {
  /** The seat that drew each line, or null. See `acrossLine` and `downLine` for the numbering. */
  readonly lines: readonly (number | null)[];
  /** The seat that closed each box, or null. A box's index is row * SIZE + column. */
  readonly boxes: readonly (number | null)[];
  readonly scores: readonly number[];
  /** The seat to play. */
  readonly turn: number;
};

export type DotsMove = { readonly line: number };

/** The line from dot (row, column) to the dot on its right. Rows 0 to SIZE, columns 0 to SIZE - 1. */
export const acrossLine = (row: number, column: number): number => row * SIZE + column;
/** The line from dot (row, column) to the dot below. Rows 0 to SIZE - 1, columns 0 to SIZE. */
export const downLine = (row: number, column: number): number => ACROSS + row * (SIZE + 1) + column;

/** The top, bottom, left and right lines of each box. */
const SIDES: readonly (readonly number[])[] = Array.from({ length: BOXES }, (_, box) => {
  const row = Math.floor(box / SIZE);
  const column = box % SIZE;
  return [acrossLine(row, column), acrossLine(row + 1, column), downLine(row, column), downLine(row, column + 1)];
});

const isOver = (state: DotsState) => isDeserted(state) || state.lines.every((line) => line !== null);

export const dots: Game<DotsState> = {
  ...CATALOG.dots,
  secrets: null,

  setup(players, seed) {
    return {
      ...takeSeats(players, CATALOG.dots),
      lines: Array<null>(LINES).fill(null),
      boxes: Array<null>(BOXES).fill(null),
      scores: players.map(() => 0),
      turn: createRandom(seed).below(players.length),
    };
  },

  applyMove(state, move, player) {
    if (isOver(state)) return refuse('over');
    const seat = seatOf(state, player);
    if (seat < 0) return refuse('not-playing');
    if (!isFields(move) || !isWhole(move.line, 0, LINES - 1)) return refuse('malformed');
    if (seat !== state.turn) return refuse('not-your-turn');
    if (state.lines[move.line] !== null) return refuse('not-allowed');
    const lines = state.lines.with(move.line, seat);
    const closed = (box: number) => state.boxes[box] === null && SIDES[box]!.every((side) => lines[side] !== null);
    const boxes = state.boxes.map((owner, box) => (closed(box) ? seat : owner));
    const gained = state.boxes.filter((_, box) => closed(box)).length;
    return accept({
      ...state,
      lines,
      boxes,
      scores: state.scores.with(seat, (state.scores[seat] ?? 0) + gained),
      // Closing a box earns another turn.
      turn: gained > 0 ? seat : seatAfter(state, seat),
    });
  },

  applyEvent(state, event) {
    if (isOver(state)) return refuse('over');
    if (event.type !== 'leave') return refuse('stale');
    const seat = seatOf(state, event.player);
    if (seat < 0) return refuse('not-playing');
    const next = withoutSeat(state, seat);
    return accept({ ...next, turn: seat === state.turn ? seatAfter(next, seat) : state.turn });
  },

  result: (state) => (isOver(state) ? rankByScore(state) : null),

  timer: () => null,

  isState(value): value is DotsState {
    if (!hasSeats(value, CATALOG.dots)) return false;
    const count = value.players.length;
    const isSeat = orNull(wholeIn(0, count - 1));
    return (
      isListOf(value.lines, LINES, isSeat) &&
      isListOf(value.boxes, BOXES, isSeat) &&
      isListOf(value.scores, count, wholeIn(0, BOXES)) &&
      isWhole(value.turn, 0, count - 1) &&
      // A turn that belongs to someone who left would freeze the game.
      (value.left[value.turn] === false || isDeserted(value))
    );
  },
};
