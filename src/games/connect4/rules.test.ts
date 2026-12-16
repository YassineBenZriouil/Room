import { describe, expect, it } from 'vitest';
import { freeze, mustAccept } from '../testing';
import { COLUMNS, connect4, landingCell, ROWS, type Connect4State } from './rules';

const players = ['Ana', 'Sam'];
const start = (): Connect4State => freeze({ ...connect4.setup(players, 'seed'), turn: 0 });
const cell = (row: number, column: number) => row * COLUMNS + column;

const drop = (state: Connect4State, column: number) =>
  mustAccept(connect4.applyMove(state, { column }, players[state.turn]!));
const playAll = (columns: number[]) => columns.reduce(drop, start());

/** A board from six rows of text: A and S are discs, and dots are empty. Ana plays next. */
const board = (...rows: string[]): Connect4State =>
  freeze({ ...start(), board: [...rows.join('')].map((disc) => (disc === 'A' ? 0 : disc === 'S' ? 1 : null)) });

describe('Connect 4', () => {
  it('drops discs to the lowest free cell and takes turns', () => {
    const state = playAll([3, 3, 3]);
    expect([cell(5, 3), cell(4, 3), cell(3, 3)].map((each) => state.board[each])).toEqual([0, 1, 0]);
    expect(state.turn).toBe(1);
    expect(landingCell(state, 3)).toBe(cell(2, 3));
    expect(connect4.result(state)).toBeNull();
  });

  it('refuses the wrong turn, a full column and a column that does not exist', () => {
    expect(connect4.applyMove(start(), { column: 0 }, 'Sam')).toEqual({ ok: false, reason: 'not-your-turn' });
    const full = playAll([0, 0, 0, 0, 0, 0]);
    expect(landingCell(full, 0)).toBeNull();
    expect(connect4.applyMove(full, { column: 0 }, 'Ana')).toEqual({ ok: false, reason: 'not-allowed' });
    expect(connect4.applyMove(full, { column: COLUMNS }, 'Ana')).toEqual({ ok: false, reason: 'malformed' });
  });

  it('finds every possible line, whichever disc finishes it, for both players', () => {
    let lines = 0;
    for (const [down, right] of [[0, 1], [1, 0], [1, 1], [1, -1]] as const) {
      for (let row = 0; row < ROWS; row++) {
        for (let column = 0; column < COLUMNS; column++) {
          const cells = [0, 1, 2, 3].map((i) => [row + down * i, column + right * i] as const);
          if (cells.some(([r, c]) => r >= ROWS || c < 0 || c >= COLUMNS)) continue;
          lines++;
          for (const seat of [0, 1]) {
            for (const [lastRow, lastColumn] of cells) {
              // Only the top disc of a vertical line can be the last one.
              if (down === 1 && right === 0 && lastRow !== row) continue;
              // Fill the column below, so that the disc lands in the missing cell.
              const discs: (number | null)[] = Array(ROWS * COLUMNS).fill(null);
              for (const [r, c] of cells) if (r !== lastRow || c !== lastColumn) discs[cell(r, c)] = seat;
              for (let r = lastRow + 1; r < ROWS; r++) discs[cell(r, lastColumn)] ??= 1 - seat;
              const state = freeze({ ...start(), board: discs, turn: seat });
              const after = drop(state, lastColumn);
              expect(after.line).toEqual(cells.map(([r, c]) => cell(r, c)).sort((a, b) => a - b));
              expect(connect4.result(after)).toEqual({ winners: [players[seat]], reason: 'finished', scores: null });
            }
          }
        }
      }
    }
    expect(lines).toBe(69);
  });

  it('wins in a game played from the start', () => {
    expect(playAll([0, 6, 1, 6, 2, 6, 3]).line).toEqual([cell(5, 0), cell(5, 1), cell(5, 2), cell(5, 3)]);
    expect(playAll([0, 1, 0, 1, 0, 1, 0]).line).toEqual([cell(2, 0), cell(3, 0), cell(4, 0), cell(5, 0)]);
    expect(playAll([0, 1, 1, 2, 2, 3, 2, 3, 3, 6, 3]).line).toEqual([cell(2, 3), cell(3, 2), cell(4, 1), cell(5, 0)]);
  });

  it('does not join the end of one row to the start of the next', () => {
    const state = board('.......', '.......', '.......', '.......', 'AA.....', 'SSS..AA');
    expect(drop(state, 4).line).toBeNull();
    const wrapped = board('.......', '.......', '.......', '.......', 'A......', 'S...AA.');
    expect(drop(wrapped, 6).line).toBeNull();
    const edges = board('.......', '.......', '.......', '.......', 'AAA....', 'SSS....');
    expect(drop(edges, 6).line).toBeNull();
  });

  it('marks five in a row, and two lines finished by one disc', () => {
    expect(drop(board('.......', '.......', '.......', '.......', '.......', 'AA.AA..'), 2).line).toHaveLength(5);
    const tall = board('.......', '.......', '.......', 'A......', 'A......', 'A.SS...');
    const crossed = board('.......', '.......', '...A...', '...A...', '...A...', 'AAAS...');
    expect(drop(tall, 0).line).toHaveLength(4);
    expect(drop(crossed, 3).line).toHaveLength(4);
    const double = board('.......', '.......', '.AAA...', '.AS....', '.SAS...', '.SSA...');
    const filled = freeze({ ...double, board: double.board.with(cell(5, 0), 1).with(cell(4, 0), 1).with(cell(3, 0), 1) });
    // Row 2 and the diagonal down to (5, 3), once its middle cells are Ana's.
    const crossing = freeze({ ...filled, board: filled.board.with(cell(3, 1), 0).with(cell(4, 2), 0) });
    expect(drop(crossing, 0).line).toEqual(
      [cell(2, 0), cell(2, 1), cell(2, 2), cell(2, 3), cell(3, 1), cell(4, 2), cell(5, 3)],
    );
  });

  it('is a draw when the board is full', () => {
    const state = playAll([
      0, 1, 0, 1, 0, 1, 1, 0, 1, 0, 1, 0, 2, 3, 2, 3, 2, 3, 3, 2, 3, 2, 3, 2, 4, 5, 4, 5, 4, 5, 5, 4, 5, 4, 5, 4, 6, 6, 6, 6, 6, 6,
    ]);
    expect(state.board.every((disc) => disc !== null)).toBe(true);
    expect(connect4.result(state)).toEqual({ winners: [], reason: 'finished', scores: null });
    expect(connect4.applyMove(state, { column: 0 }, 'Ana')).toEqual({ ok: false, reason: 'over' });
  });

  it('refuses a winning line that is not on the board', () => {
    const won = playAll([0, 6, 1, 6, 2, 6, 3]);
    expect(connect4.isState(won)).toBe(true);
    expect(connect4.isState({ ...won, line: [0, 1, 2, 3] })).toBe(false);
    expect(connect4.isState({ ...won, line: won.line!.slice(1) })).toBe(false);
  });
});
