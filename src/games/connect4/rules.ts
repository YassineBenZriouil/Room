import { CATALOG } from '../catalog';
import { isFields, isListOf, isWhole, orNull, wholeIn } from '../check';
import { createRandom } from '../random';
import { accept, activeSeats, hasSeats, isDeserted, refuse, seatOf, takeSeats, withoutSeat, type Seats } from '../seats';
import type { Game } from '../types';

export const COLUMNS = 7;
export const ROWS = 6;
const CELLS = COLUMNS * ROWS;

export type Connect4State = Seats & {
  /** The seat in each cell, or null. Row 0 is the top, and a cell's index is row * COLUMNS + column. */
  readonly board: readonly (number | null)[];
  /** The seat to play. */
  readonly turn: number;
  /** The cells of the winning line or lines, in order, or null. */
  readonly line: readonly number[] | null;
};

export type Connect4Move = { readonly column: number };

/** The cell where a disc dropped in this column would land, or null if the column is full. */
export function landingCell(state: Connect4State, column: number): number | null {
  for (let row = ROWS - 1; row >= 0; row--) {
    const cell = row * COLUMNS + column;
    if (state.board[cell] === null) return cell;
  }
  return null;
}

const DIRECTIONS = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
] as const;

/** Every cell in a line of four or more through this one. One disc can finish two lines at once. */
function lineThrough(board: Connect4State['board'], cell: number): number[] | null {
  const seat = board[cell];
  const run = (rowStep: number, columnStep: number): number[] => {
    const cells: number[] = [];
    let row = Math.floor(cell / COLUMNS) + rowStep;
    let column = (cell % COLUMNS) + columnStep;
    while (row >= 0 && row < ROWS && column >= 0 && column < COLUMNS && board[row * COLUMNS + column] === seat) {
      cells.push(row * COLUMNS + column);
      row += rowStep;
      column += columnStep;
    }
    return cells;
  };
  const won = new Set<number>();
  for (const [rowStep, columnStep] of DIRECTIONS) {
    const cells = [cell, ...run(rowStep, columnStep), ...run(-rowStep, -columnStep)];
    if (cells.length >= 4) for (const each of cells) won.add(each);
  }
  return won.size > 0 ? [...won].sort((a, b) => a - b) : null;
}

const isOver = (state: Connect4State) =>
  state.line !== null || isDeserted(state) || state.board.every((cell) => cell !== null);

export const connect4: Game<Connect4State> = {
  ...CATALOG.connect4,
  secrets: null,

  setup(players, seed) {
    return {
      ...takeSeats(players, CATALOG.connect4),
      board: Array<null>(CELLS).fill(null),
      turn: createRandom(seed).below(2),
      line: null,
    };
  },

  applyMove(state, move, player) {
    if (isOver(state)) return refuse('over');
    const seat = seatOf(state, player);
    if (seat < 0) return refuse('not-playing');
    if (!isFields(move) || !isWhole(move.column, 0, COLUMNS - 1)) return refuse('malformed');
    if (seat !== state.turn) return refuse('not-your-turn');
    const cell = landingCell(state, move.column);
    if (cell === null) return refuse('not-allowed');
    const board = state.board.with(cell, seat);
    return accept({ ...state, board, turn: 1 - seat, line: lineThrough(board, cell) });
  },

  applyEvent(state, event) {
    if (isOver(state)) return refuse('over');
    if (event.type !== 'leave') return refuse('stale');
    const seat = seatOf(state, event.player);
    return seat < 0 ? refuse('not-playing') : accept(withoutSeat(state, seat));
  },

  result(state) {
    if (!isOver(state)) return null;
    const winner = state.line ? state.board[state.line[0] ?? -1] : isDeserted(state) ? activeSeats(state)[0] : null;
    return {
      winners: typeof winner === 'number' ? [state.players[winner]!] : [],
      reason: state.line === null && isDeserted(state) ? 'left' : 'finished',
      scores: null,
    };
  },

  timer: () => null,

  isState(value): value is Connect4State {
    if (
      !hasSeats(value, CATALOG.connect4) ||
      !isListOf(value.board, CELLS, orNull(wholeIn(0, 1))) ||
      !isWhole(value.turn, 0, 1)
    ) {
      return false;
    }
    if (value.line === null) return true;
    const { board, line } = value;
    if (!Array.isArray(line) || line.length < 4 || !isListOf(line, line.length, wholeIn(0, CELLS - 1))) return false;
    const seat = board[line[0]!];
    return new Set(line).size === line.length && typeof seat === 'number' && line.every((cell) => board[cell] === seat);
  },
};
