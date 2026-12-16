import { beforeAll, describe, expect, it } from 'vitest';
import type { Connect4State } from './connect4/rules';
import { landingCell } from './connect4/rules';
import type { DotsState } from './dots/rules';
import { drawerSeat, mayGuess, type DrawState } from './draw/state';
import { WORDS } from './draw/words';
import { GAMES, loadGame, type Game, type GameId, type Json } from './index';
import { sealAnswer, type QuizState } from './quiz/state';
import { createRandom, type Random } from './random';
import { freeze, mustAccept, PEOPLE } from './testing';

// Every game in the registry must pass these. A new game only needs its legal moves listed here.

type SeatMove = { seat: number; move: Json };
const SALT = '0'.repeat(32);

/** Moves the rules should accept now. May be empty only while a timer is running. */
const LEGAL: Record<GameId, (state: never) => SeatMove[]> = {
  connect4: (state: Connect4State) =>
    [0, 1, 2, 3, 4, 5, 6]
      .filter((column) => landingCell(state, column) !== null)
      .map((column) => ({ seat: state.turn, move: { column } })),
  dots: (state: DotsState) =>
    state.lines.flatMap((owner, line) => (owner === null ? [{ seat: state.turn, move: { line } }] : [])),
  draw: (state: DrawState) => {
    const { turn } = state;
    const seat = drawerSeat(state);
    if (state.phase === 'choose') return [3, 4, 5, 6, 7, 8].map((length) => ({ seat, move: { type: 'choose', turn, length } }));
    if (state.phase === 'draw') {
      return state.players.flatMap((_, guesser) => {
        if (!mayGuess(state, guesser)) return [];
        const verdict = (kind: string, text: string | null) => ({ seat, move: { type: 'verdict', turn, seat: guesser, verdict: kind, text } });
        // Mostly wrong, with the widest text allowed, so that the state gets as big as it can.
        return [...Array.from({ length: 12 }, () => verdict('wrong', '𝒜'.repeat(24))), verdict('close', null), verdict('right', null)];
      });
    }
    const word = WORDS.find((each) => each.length === state.wordLength);
    return word && state.word === null && !state.left[seat] ? [{ seat, move: { type: 'reveal', turn, word } }] : [];
  },
  quiz: (state: QuizState) => {
    const { turn } = state;
    return state.players.flatMap((player, seat): SeatMove[] => {
      if (state.left[seat]) return [];
      const choice = (seat + turn) % 4;
      if (state.phase === 'answer' && state.sealed[seat] === null) {
        return [{ seat, move: { type: 'seal', turn, sealed: sealAnswer(state, player, choice, SALT) } }];
      }
      const canOpen = state.phase === 'reveal' && state.sealed[seat] !== null && state.answers[seat] === null;
      return canOpen ? [{ seat, move: { type: 'open', turn, choice, salt: SALT } }] : [];
    });
  },
};

const TYPES = ['choose', 'verdict', 'skip', 'reveal', 'seal', 'open', 'leave', 'time-up', 'nonsense'];
const JUNK: unknown[] = [
  undefined, null, true, 0, 3, -1, 3.5, NaN, Infinity, '', '3', 'x'.repeat(100_000), [], [0], [[[]]], {}, () => 3, Symbol('x'), 1n,
  { column: '3' }, { column: 3.5 }, { column: -1 }, { column: 7 }, { column: NaN }, { column: null }, { column: [3] },
  { line: '3' }, { line: 0.5 }, { line: -1 }, { line: 60 }, { line: { valueOf: () => 3 } },
  JSON.parse('{"__proto__": {"column": 3, "line": 3}}'), Object.create(null),
  ...TYPES.flatMap((type) => [
    { type },
    { type, turn: '0' },
    { type, turn: -1 },
    { type, turn: 0, length: 999, seat: 9, verdict: 'maybe', text: 7, word: 'x'.repeat(9999), sealed: 'zz', choice: 9, salt: '' },
    { type, turn: 0, length: '5', seat: '1', verdict: 'wrong', text: '‮', word: ['cat'], sealed: [], choice: '1', salt: SALT },
    { type, turn: 0, seat: 0, verdict: 'right', text: 'cat', word: 'notaword', choice: 1.5, sealed: null },
  ]).filter((move) => move.type !== 'skip'),
  { type: 'skip' },
  { type: 'skip', turn: '0' },
];

const bytes = (value: Json) => new TextEncoder().encode(JSON.stringify(value)).length;
const largest: Record<string, number> = {};

describe.each(GAMES)('$name follows the contract', (info) => {
  let game: Game;
  beforeAll(async () => {
    game = await loadGame(info.id);
  });
  const legal = (state: Json) => LEGAL[info.id](state as never);

  const counts = Array.from({ length: info.maxPlayers - info.minPlayers + 1 }, (_, i) => info.minPlayers + i);

  function checkState(state: Json) {
    expect(JSON.parse(JSON.stringify(state))).toStrictEqual(state);
    expect(game.isState(state)).toBe(true);
    largest[info.id] = Math.max(largest[info.id] ?? 0, bytes(state));
    // Half of Trystero's 16 KiB, so that the host has room for its own fields.
    expect(bytes(state)).toBeLessThan(8 * 1024);
  }

  /** Plays to the end, checking every state on the way. */
  function play(count: number, random: Random, options: { leaveChance: number; timeChance: number }) {
    const players = PEOPLE.slice(0, count);
    let state = freeze(game.setup(players, `game ${random.below(1e9)}`));
    const timers = new Set<string>();
    for (let step = 0; step < 2000; step++) {
      checkState(state);
      const result = game.result(state);
      const timer = game.timer(state);
      if (result) {
        expect(timer).toBeNull();
        for (const winner of result.winners) expect(players).toContain(winner);
        return { state, result, players };
      }
      if (timer) {
        expect(timer.ms).toBeGreaterThan(0);
        timers.add(timer.id);
      }
      const moves = legal(state);
      const here = players.filter((player) => game.applyEvent(state, { type: 'leave', player }).ok);
      if (here.length > 0 && random.below(100) < options.leaveChance) {
        const player = here[random.below(here.length)]!;
        state = mustAccept(game.applyEvent(state, { type: 'leave', player }));
        expect(game.applyEvent(state, { type: 'leave', player }).ok).toBe(false);
        for (const { move } of moves.slice(0, 3)) expect(game.applyMove(state, move, player).ok).toBe(false);
      } else if (timer && (moves.length === 0 || random.below(100) < options.timeChance)) {
        const event = { type: 'time-up', timer: timer.id } as const;
        state = mustAccept(game.applyEvent(state, event));
        // Two hosts may report the same countdown during a handover.
        expect(game.applyEvent(state, event).ok).toBe(false);
      } else {
        expect(moves.length, 'nothing can happen any more').toBeGreaterThan(0);
        const { seat, move } = moves[random.below(moves.length)]!;
        freeze(move);
        expect(game.applyMove(state, move, 'a stranger')).toEqual({ ok: false, reason: 'not-playing' });
        const next = mustAccept(game.applyMove(state, move, players[seat]!));
        expect(game.applyMove(state, move, players[seat]!)).toEqual({ ok: true, state: next });
        state = next;
      }
    }
    throw new Error('The game did not end.');
  }

  it.each(counts)('always ends, with %i players', (count) => {
    const random = createRandom(`${info.id} ${count}`);
    for (let i = 0; i < 25; i++) {
      expect(play(count, random, { leaveChance: 0, timeChance: i % 3 === 0 ? 20 : 0 }).result.reason).toBe('finished');
    }
  });

  it.each(counts)('always ends when people leave, with %i players', (count) => {
    const random = createRandom(`${info.id} ${count} leaving`);
    for (let i = 0; i < 25; i++) {
      const { result, state, players } = play(count, random, { leaveChance: 4, timeChance: 10 });
      const { left } = state as unknown as { left: boolean[] };
      for (const winner of result.winners) expect(left[players.indexOf(winner)]).toBe(false);
    }
  });

  it.each(counts)('gives the win to the last of %i players', (count) => {
    const players = PEOPLE.slice(0, count);
    let state = freeze(game.setup(players, 'seed'));
    for (const player of players.slice(1)) {
      expect(game.result(state)).toBeNull();
      state = mustAccept(game.applyEvent(state, { type: 'leave', player }));
      checkState(state);
    }
    expect(game.result(state)).toMatchObject({ winners: [players[0]], reason: 'left' });
  });

  it('ends without any moves if it has timers', () => {
    let state = freeze(game.setup(PEOPLE.slice(0, info.maxPlayers), 'seed'));
    for (let timer = game.timer(state); timer; timer = game.timer(state)) {
      state = mustAccept(game.applyEvent(state, { type: 'time-up', timer: timer.id }));
    }
    expect(game.result(state) !== null).toBe(game.timer(freeze(game.setup(PEOPLE.slice(0, info.maxPlayers), 'seed'))) !== null);
  });

  it('refuses junk at every point, without throwing', () => {
    const random = createRandom(info.id);
    const players = PEOPLE.slice(0, info.maxPlayers);
    let state = freeze(game.setup(players, 'seed'));
    while (!game.result(state)) {
      for (const move of JUNK) for (const player of players) expect(game.applyMove(state, move, player).ok).toBe(false);
      for (const player of [undefined, null, 0, {}, '', '__proto__', 'constructor']) {
        for (const move of [null, legal(state)[0]?.move]) expect(game.applyMove(state, move, player as string).ok).toBe(false);
      }
      expect(game.applyEvent(state, { type: 'time-up', timer: 'no such timer' }).ok).toBe(false);
      expect(game.applyEvent(state, { type: 'leave', player: 'a stranger' }).ok).toBe(false);
      const moves = legal(state);
      const timer = game.timer(state);
      const choice = moves[random.below(Math.max(1, moves.length))];
      state = mustAccept(
        choice ? game.applyMove(state, choice.move, players[choice.seat]!) : game.applyEvent(state, { type: 'time-up', timer: timer!.id }),
      );
    }
  });

  it('copes with junk as private memory, actions and messages', () => {
    const players = PEOPLE.slice(0, info.maxPlayers);
    let state = freeze(game.setup(players, 'seed'));
    for (let i = 0; i < 12 && game.secrets && !game.result(state); i++) {
      for (const player of [...players, 'a stranger']) {
        const { memory } = game.secrets.step(state, player, null, 'secret', { type: 'state' });
        for (const junk of JUNK) {
          for (const input of [
            { type: 'state' } as const,
            { type: 'act', action: junk } as const,
            { type: 'message', from: players[1]!, message: junk } as const,
          ]) {
            for (const kept of [memory, junk]) {
              const step = game.secrets.step(state, player, kept, 'secret', input);
              expect(JSON.parse(JSON.stringify(step))).toStrictEqual(step);
            }
          }
        }
      }
      const choice = legal(state)[0];
      const timer = game.timer(state);
      state = mustAccept(
        choice ? game.applyMove(state, choice.move, players[choice.seat]!) : game.applyEvent(state, { type: 'time-up', timer: timer!.id }),
      );
    }
  });

  it('refuses everything after the end', () => {
    const { state, players } = play(info.maxPlayers, createRandom('end'), { leaveChance: 0, timeChance: 0 });
    for (const move of [...JUNK, ...legal(state).map((each) => each.move)]) {
      expect(game.applyMove(state, move, players[0]!)).toEqual({ ok: false, reason: 'over' });
    }
    expect(game.applyEvent(state, { type: 'leave', player: players[0]! })).toEqual({ ok: false, reason: 'over' });
  });

  it('depends only on the players and the seed', () => {
    const players = PEOPLE.slice(0, info.maxPlayers);
    expect(game.setup(players, 'one')).toStrictEqual(game.setup(players, 'one'));
    const starts = Array.from({ length: 30 }, (_, i) => JSON.stringify(game.setup(players, `seed ${i}`)));
    expect(new Set(starts).size).toBeGreaterThan(1);
  });

  it('refuses a wrong player list', () => {
    const names = [...PEOPLE, 'Fay', 'Gus'];
    for (const players of [[], names.slice(0, info.minPlayers - 1), names.slice(0, info.maxPlayers + 1), ['Ana', 'Ana'], ['Ana', '']]) {
      expect(() => game.setup(players, 'seed')).toThrow(RangeError);
    }
  });

  it('refuses broken states, and copes with any state it lets through', () => {
    for (const value of JUNK) expect(game.isState(value)).toBe(false);
    const random = createRandom(`${info.id} broken`);
    const players = PEOPLE.slice(0, info.maxPlayers);
    const values = [undefined, null, -1, 0, 1, 2, 99, 0.5, 'x', true, false, [], [0, 1], {}, 'reveal', 'draw', 'answer', 'choose', 'over', 'show'];
    let state = freeze(game.setup(players, 'seed'));
    let refused = 0;
    for (let round = 0; round < 1500; round++) {
      if (round % 30 === 29 && !game.result(state)) {
        const moves = legal(state);
        const choice = moves[random.below(Math.max(1, moves.length))];
        const timer = game.timer(state);
        if (choice) state = mustAccept(game.applyMove(state, choice.move, players[choice.seat]!));
        else if (timer) state = mustAccept(game.applyEvent(state, { type: 'time-up', timer: timer.id }));
      }
      const broken = structuredClone(state) as Record<string, unknown>;
      const key = Object.keys(broken)[random.below(Object.keys(broken).length)]!;
      const field = broken[key];
      const value = values[random.below(values.length)];
      if (Array.isArray(field) && field.length > 0 && random.below(2) === 0) field[random.below(field.length)] = value;
      else broken[key] = value;
      if (!game.isState(broken)) {
        refused++;
        continue;
      }
      freeze(broken);
      const timer = game.timer(broken);
      game.result(broken);
      if (timer) game.applyEvent(broken, { type: 'time-up', timer: timer.id });
      for (const player of players) {
        game.applyEvent(broken, { type: 'leave', player });
        for (const { move } of legal(state)) game.applyMove(broken, move, player);
        game.secrets?.step(broken, player, null, 'secret', { type: 'state' });
      }
    }
    expect(refused).toBeGreaterThan(500);
  });
});

it('checked the size of every game', () => {
  expect(Object.keys(largest).sort()).toEqual(GAMES.map((game) => game.id).sort());
  console.info('Largest states in bytes:', largest);
});
