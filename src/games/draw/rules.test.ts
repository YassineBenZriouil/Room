import { describe, expect, it } from 'vitest';
import type { Json } from '../types';
import { mustAccept, PEOPLE, Table, textsIn } from '../testing';
import { cleanGuess, judge } from './guess';
import { draw } from './rules';
import { readDrawMemory } from './secrets';
import { drawerSeat, MAX_TRIES, type DrawState } from './state';
import { WORDS } from './words';

class DrawTable extends Table<DrawState> {
  get drawer() {
    return this.state.players[drawerSeat(this.state)]!;
  }
  get guessers() {
    return this.players.filter((player, seat) => player !== this.drawer && !this.state.left[seat]);
  }
  get memory() {
    return readDrawMemory(this.state, this.memories.get(this.drawer))!;
  }
  choose(index = 0): string {
    this.act(this.drawer, { type: 'choose', index });
    return this.memory.word!;
  }
  guess(player: string, text: string) {
    this.act(player, { type: 'guess', text });
  }
  score(player: string) {
    return this.state.scores[this.players.indexOf(player)];
  }
}
const table = (count: number, seed?: string) => new DrawTable(draw, PEOPLE.slice(0, count), seed);

describe('the word list', () => {
  it('has about 200 different plain words', () => {
    expect(WORDS.length).toBeGreaterThanOrEqual(200);
    expect(new Set(WORDS).size).toBe(WORDS.length);
    for (const word of WORDS) expect(word).toMatch(/^[a-z]{3,}$/);
  });

  it('has more words of every length than a guesser has tries', () => {
    for (const { length } of WORDS) expect(WORDS.filter((word) => word.length === length).length).toBeGreaterThan(MAX_TRIES);
  });
});

describe('guess matching', () => {
  it.each(['snowman', 'SnowMan', ' snow man ', 'snów-mán', 'a snowman', 'The Snowman!', 'ｓｎｏｗｍａｎ'])('accepts %j', (guess) =>
    expect(judge('snowman', guess)).toBe('right'),
  );
  it.each([
    ['cat', 'cats'],
    ['cat', 'a black cat'],
    ['cat', 'catt'],
    ['elephant', 'elefant'],
    ['butterfly', 'buterfly'],
  ])('calls a guess that would give %j away close: %j', (word, guess) => expect(judge(word, guess)).toBe('close'));
  it.each([['cat', 'dog'], ['snowman', 'snow'], ['apple', 'pear'], ['ant', 'the']])('refuses %j for %j', (word, guess) =>
    expect(judge(word, guess)).toBe('wrong'),
  );
  it('accepts every word for itself', () => {
    for (const word of WORDS) expect(judge(word, word.toUpperCase())).toBe('right');
  });

  it('cleans guesses, and refuses ones that cannot be shown', () => {
    expect(cleanGuess('  big   dog ')).toBe('big dog');
    expect(cleanGuess('x'.repeat(24))).toHaveLength(24);
    for (const bad of ['', '  ', '...', 'x'.repeat(25), 'x'.repeat(1e6), 'a‮b', 'a\u0000b', '\ud800a', null, 7, ['cat']]) {
      expect(cleanGuess(bad)).toBeNull();
    }
  });
});

describe('a turn', () => {
  it('offers the drawer three words that do not depend on the shared seed', () => {
    const game = table(3);
    expect(new Set(game.memory.choices).size).toBe(3);
    const offer = (secret: string) => draw.secrets!.step(game.state, game.drawer, null, secret, { type: 'state' }).memory;
    expect(offer('one')).toEqual(offer('one'));
    expect(offer('one')).not.toEqual(offer('two'));
    for (const guesser of game.guessers) expect(game.memories.get(guesser)).toBeNull();
  });

  it('shares only the length of the chosen word', () => {
    const game = table(3);
    const word = game.choose(1);
    expect(word).toBe(game.memory.choices[1]);
    expect(game.state).toMatchObject({ phase: 'draw', wordLength: word.length, word: null });
    game.act(game.drawer, { type: 'choose', index: 2 });
    expect(game.memory.word).toBe(word);
  });

  it('scores 3, 2 and 1 by order, and 1 for the drawer each time', () => {
    const game = table(4);
    const word = game.choose();
    const { drawer, guessers } = game;
    game.guess(guessers[1]!, word);
    expect([game.score(guessers[1]!), game.score(drawer)]).toEqual([3, 1]);
    game.guess(guessers[1]!, word);
    game.guess(drawer, word);
    expect(game.state.guessed).toHaveLength(1);
    game.guess(guessers[0]!, word);
    expect(game.state.phase).toBe('draw');
    game.guess(guessers[2]!, word);
    expect([game.score(guessers[0]!), game.score(guessers[2]!), game.score(drawer)]).toEqual([2, 1, 3]);
    expect(game.state).toMatchObject({ phase: 'reveal', ending: 'all-guessed', word });
  });

  it('shows wrong guesses, but not close ones', () => {
    const game = table(3);
    const word = game.choose();
    game.guess(game.guessers[0]!, 'zzzzzzzzzzzzzzzz');
    game.guess(game.guessers[0]!, `${word}s`);
    expect(game.state.feed.map(({ verdict, text }) => [verdict, text])).toEqual([['wrong', 'zzzzzzzzzzzzzzzz'], ['close', null]]);
  });

  it('stops someone who tries every word', () => {
    const game = table(3);
    const word = game.choose();
    for (let i = 0; i < MAX_TRIES + 5; i++) game.guess(game.guessers[0]!, 'zzzzzzzzzzzzzzzz');
    game.guess(game.guessers[0]!, word);
    expect(game.state.tries[game.players.indexOf(game.guessers[0]!)]).toBe(MAX_TRIES);
    expect(game.state.guessed).toEqual([]);
  });

  it('ends on time, shows the word, and does not offer it again', () => {
    const game = table(2);
    const { drawer } = game;
    const word = game.choose();
    game.timeUp();
    expect(game.state).toMatchObject({ phase: 'reveal', ending: 'time', word });
    game.timeUp();
    expect(game.drawer).not.toBe(drawer);
    expect(game.state).toMatchObject({ phase: 'choose', turn: 1, wordLength: null, word: null, pastWords: [word], feed: [] });
  });

  it('moves on if the drawer does not choose, gives up, or has lost the word', () => {
    const game = table(3);
    game.timeUp();
    expect(game.state).toMatchObject({ phase: 'reveal', ending: 'not-chosen', word: null });
    game.timeUp();
    game.act(game.drawer, { type: 'skip' });
    expect(game.state.ending).toBe('skipped');
    game.timeUp();
    game.choose();
    game.memories.delete(game.drawer);
    game.input(game.drawer, { type: 'state' });
    expect(game.state.ending).toBe('skipped');
  });

  it('only listens to the drawer', () => {
    const game = table(3);
    const word = game.choose();
    const { state } = game;
    const seat = state.players.indexOf(game.guessers[0]!);
    const moves = [
      { type: 'verdict', turn: 0, seat, verdict: 'right', text: null },
      { type: 'reveal', turn: 0, word },
      { type: 'skip', turn: 0 },
    ];
    for (const move of moves) {
      expect(draw.applyMove(state, move, game.guessers[0]!)).toEqual({ ok: false, reason: 'not-your-turn' });
    }
    // The word may not be shown while people are still guessing, and no verdict may carry it.
    expect(draw.applyMove(state, moves[1], game.drawer)).toEqual({ ok: false, reason: 'not-allowed' });
    expect(draw.applyMove(state, { ...moves[0], text: word }, game.drawer)).toEqual({ ok: false, reason: 'malformed' });
    expect(draw.applyMove(state, { ...moves[0], turn: 1 }, game.drawer)).toEqual({ ok: false, reason: 'stale' });
  });

  it('ignores guesses from people who are not playing, or for another turn', () => {
    const game = table(3);
    const word = game.choose();
    const before = game.state;
    game.input(game.drawer, { type: 'message', from: 'a stranger', message: { type: 'guess', turn: 0, text: word } });
    game.input(game.drawer, { type: 'message', from: game.guessers[0]!, message: { type: 'guess', turn: 1, text: word } });
    for (const message of [null, 7, 'guess', {}, { type: 'guess', turn: 0, text: 9 }]) {
      game.input(game.drawer, { type: 'message', from: game.guessers[0]!, message });
    }
    expect(game.state).toBe(before);
  });
});

describe('the whole game', () => {
  it('gives everyone the same number of turns', () => {
    for (const [count, turns] of [[2, 6], [3, 6], [4, 8]] as const) {
      const game = table(count);
      const drawn: string[] = [];
      while (game.state.phase !== 'over') {
        if (game.state.phase === 'choose') drawn.push(game.drawer);
        game.timeUp();
      }
      expect(drawn).toHaveLength(turns);
      for (const player of game.players) expect(drawn.filter((each) => each === player)).toHaveLength(turns / count);
      expect(draw.result(game.state)!.winners).toEqual([]);
    }
  });

  it('ends the turn if the drawer leaves, and skips them from then on', () => {
    const game = table(3);
    const { drawer } = game;
    game.choose();
    game.leave(drawer);
    expect(game.state).toMatchObject({ phase: 'reveal', ending: 'drawer-left', word: null });
    while (game.state.phase !== 'over') {
      game.timeUp();
      if (game.state.phase === 'choose') expect(game.drawer).not.toBe(drawer);
    }
  });

  it('ends the turn if the only person still guessing leaves', () => {
    const game = table(3);
    const word = game.choose();
    const [first, second] = game.guessers;
    game.guess(first!, word);
    game.leave(second!);
    expect(game.state).toMatchObject({ phase: 'reveal', ending: 'all-guessed', word });
  });

  it('never lets anyone but the drawer see the word before the turn is over', () => {
    for (let round = 0; round < 10; round++) {
      const game = table(4, `game ${round}`);
      while (game.state.phase !== 'over') {
        const before = game.seen.length;
        const { choices } = game.memory;
        const word = game.choose(round % 3);
        const { drawer, guessers } = game;
        game.guess(guessers[0]!, `is it a ${word}`);
        game.guess(guessers[1]!, `${word.slice(0, -1)}`);
        game.guess(guessers[1]!, 'something else');
        game.guess(guessers[0]!, word);
        game.guess(guessers[1]!, word);
        expect(game.state.phase).toBe('draw');
        const visible = game.seen.slice(before).filter(({ to }) => to !== drawer);
        expect(visible.length).toBeGreaterThan(5);
        for (const { data } of visible) {
          // Words from earlier turns are public, and may contain this one.
          for (const text of textsIn({ ...(data as { [key: string]: Json }), pastWords: null })) {
            for (const secret of choices) expect(text.toLowerCase().replaceAll(' ', '')).not.toContain(secret);
          }
        }
        game.timeUp();
        expect(game.state.word).toBe(word);
        game.timeUp();
      }
    }
  });

  it('carries on from the shared state after the host changes', () => {
    const game = table(3);
    const word = game.choose();
    const copy = JSON.parse(JSON.stringify(game.state)) as unknown;
    if (!draw.isState(copy)) throw new Error('The copy was refused.');
    const guesser = game.guessers[0]!;
    const { moves } = draw.secrets!.step(copy, game.drawer, game.memory, 'secret', {
      type: 'message',
      from: guesser,
      message: { type: 'guess', turn: 0, text: word },
    });
    expect(mustAccept(draw.applyMove(copy, moves[0], game.drawer)).guessed).toEqual([game.players.indexOf(guesser)]);
  });
});
