import { describe, expect, it } from 'vitest';
import { freeze, mustAccept } from '../testing';
import { acrossLine, BOXES, dots, downLine, LINES, SIZE, type DotsState } from './rules';

const four = ['Ana', 'Sam', 'Zoe', 'Max'];
const start = (count: number): DotsState => freeze({ ...dots.setup(four.slice(0, count), 'seed'), turn: 0 });
const draw = (state: DotsState, line: number) => mustAccept(dots.applyMove(state, { line }, state.players[state.turn]!));
const around = (row: number, column: number) => [
  acrossLine(row, column),
  acrossLine(row + 1, column),
  downLine(row, column),
  downLine(row, column + 1),
];

describe('Dots and Boxes', () => {
  it('numbers every line once', () => {
    const across = Array.from({ length: SIZE + 1 }, (_, row) => Array.from({ length: SIZE }, (_, column) => acrossLine(row, column)));
    const down = Array.from({ length: SIZE }, (_, row) => Array.from({ length: SIZE + 1 }, (_, column) => downLine(row, column)));
    expect([...across, ...down].flat()).toEqual(Array.from({ length: LINES }, (_, line) => line));
  });

  it('passes the turn round the table, and refuses a line twice', () => {
    let state = start(3);
    for (const turn of [1, 2, 0]) {
      state = draw(state, turn);
      expect(state.turn).toBe(turn);
    }
    expect(dots.applyMove(state, { line: 1 }, 'Ana')).toEqual({ ok: false, reason: 'not-allowed' });
    expect(dots.applyMove(state, { line: 9 }, 'Sam')).toEqual({ ok: false, reason: 'not-your-turn' });
  });

  it.each([[0, 0], [2, 2], [4, 4], [0, 4], [4, 0]])('gives the box at row %i, column %i and another turn to whoever closes it', (row, column) => {
    const state = around(row, column).reduce(draw, start(2));
    expect(state.boxes.flatMap((owner, box) => (owner === null ? [] : [[box, owner]]))).toEqual([[row * SIZE + column, 1]]);
    expect(state.scores).toEqual([0, 1]);
    expect(state.turn).toBe(1);
  });

  it('closes two boxes with one line', () => {
    const shared = downLine(0, 1);
    const others = [...new Set([...around(0, 0), ...around(0, 1)])].filter((line) => line !== shared);
    const state = [...others, shared].reduce(draw, start(2));
    expect(state.scores).toEqual([2, 0]);
    expect(state.turn).toBe(0);
  });

  it('ends with every box owned, and two players never tie', () => {
    const state = Array.from({ length: LINES }, (_, line) => line).reduce(draw, start(2));
    expect(state.scores.reduce((a, b) => a + b)).toBe(BOXES);
    const result = dots.result(state)!;
    expect(result.winners).toHaveLength(1);
    expect(result.reason).toBe('finished');
  });

  it('shares a tie', () => {
    const state = freeze({ ...start(3), lines: Array<number>(LINES).fill(0), scores: [10, 5, 10] });
    expect(dots.result(state)!.winners).toEqual(['Ana', 'Zoe']);
  });

  it('carries on without a player who leaves, but they cannot win', () => {
    let state: DotsState = freeze({ ...start(3), scores: [9, 1, 2] });
    state = mustAccept(dots.applyEvent(state, { type: 'leave', player: 'Ana' }));
    expect(state.turn).toBe(1);
    state = draw(draw(state, 0), 1);
    expect(state.turn).toBe(1);
    const done = freeze({ ...state, lines: Array<number>(LINES).fill(0) });
    expect(dots.result(done)).toEqual({
      winners: ['Zoe'],
      reason: 'finished',
      scores: [{ player: 'Ana', score: 9 }, { player: 'Sam', score: 1 }, { player: 'Zoe', score: 2 }],
    });
  });
});
