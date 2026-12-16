import { describe, expect, it } from 'vitest';
import { PEOPLE, Table } from '../testing';
import { QUESTIONS } from './questions';
import { currentQuestion, quiz } from './rules';
import { QUESTIONS_PER_GAME, type QuizMove, type QuizState } from './state';

const table = (count = 3, seed?: string) => new Table<QuizState>(quiz, PEOPLE.slice(0, count), seed);
const rightPlace = (state: QuizState) => state.orders[state.turn]!.indexOf(0);
const answer = (game: Table<QuizState>, player: string, right: boolean) =>
  game.act(player, { type: 'answer', choice: (rightPlace(game.state) + (right ? 0 : 1)) % 4 });
const movesIn = (game: Table<QuizState>) => game.seen.map(({ data }) => data as QuizMove);

describe('the questions', () => {
  it('has about 80, all different, each with four different options', () => {
    expect(QUESTIONS.length).toBeGreaterThanOrEqual(80);
    expect(new Set(QUESTIONS.map(({ text }) => text)).size).toBe(QUESTIONS.length);
    for (const { text, options } of QUESTIONS) {
      expect(text).toMatch(/\?$/);
      expect(new Set(options.map((option) => option.toLowerCase())).size).toBe(4);
    }
  });

  it('puts the right answer in every place', () => {
    const places = Array.from({ length: 40 }, (_, i) => quiz.setup(['Ana', 'Sam'], `${i}`).orders.map((order) => order.indexOf(0))).flat();
    for (const place of [0, 1, 2, 3]) expect(places.filter((each) => each === place).length).toBeGreaterThan(60);
  });
});

describe('Quick quiz', () => {
  it('lets everyone answer at once, then shows and scores the answers', () => {
    const game = table();
    const [ana, sam, zoe] = PEOPLE as [string, string, string];
    expect(currentQuestion(game.state).right).toBeNull();
    answer(game, zoe, true);
    answer(game, ana, false);
    expect(game.state).toMatchObject({ phase: 'answer', answers: [null, null, null] });
    expect(game.state.sealed.map((sealed) => sealed !== null)).toEqual([true, false, true]);
    answer(game, sam, true);
    const right = rightPlace(game.state);
    expect(game.state).toMatchObject({ phase: 'show', scores: [0, 1, 1], answers: [(right + 1) % 4, right, right] });
    const shown = currentQuestion(game.state);
    expect(shown.options[shown.right!]).toBe(QUESTIONS[game.state.questions[0]!]!.options[0]);
    game.timeUp();
    expect(game.state).toMatchObject({ phase: 'answer', turn: 1, sealed: [null, null, null], answers: [null, null, null] });
  });

  it('keeps the first answer', () => {
    const game = table();
    answer(game, PEOPLE[0]!, true);
    const { sealed } = game.state;
    answer(game, PEOPLE[0]!, false);
    expect(game.state.sealed).toEqual(sealed);
  });

  it('opens no answer until nobody can answer any more', () => {
    const game = table();
    answer(game, PEOPLE[0]!, true);
    answer(game, PEOPLE[1]!, true);
    expect(movesIn(game).filter(({ type }) => type === 'open')).toEqual([]);
    game.timeUp();
    expect(movesIn(game).filter(({ type }) => type === 'open')).toHaveLength(2);
    expect(game.state).toMatchObject({ phase: 'show', scores: [1, 1, 0] });
  });

  it('makes a copied, changed or early answer useless', () => {
    const [ana, sam, zoe] = PEOPLE as [string, string, string];
    const game = table();
    answer(game, ana, true);
    const sealed = game.state.sealed[0]!;
    const copied = quiz.applyMove(game.state, { type: 'seal', turn: 0, sealed }, sam);
    if (!copied.ok) throw new Error(copied.reason);
    const { memory } = quiz.secrets!.step(game.state, ana, game.memories.get(ana), `secret of ${ana}`, { type: 'state' });
    const revealing = quiz.applyEvent(copied.state, { type: 'time-up', timer: quiz.timer(copied.state)!.id });
    if (!revealing.ok) throw new Error(revealing.reason);
    const [open] = quiz.secrets!.step(revealing.state, ana, memory, `secret of ${ana}`, { type: 'state' }).moves as [QuizMove];
    if (open.type !== 'open') throw new Error('Expected Ana to open her answer.');
    expect(quiz.applyMove(copied.state, open, ana)).toEqual({ ok: false, reason: 'not-allowed' });
    expect(quiz.applyMove(revealing.state, open, sam)).toEqual({ ok: false, reason: 'not-allowed' });
    expect(quiz.applyMove(revealing.state, open, zoe)).toEqual({ ok: false, reason: 'not-allowed' });
    expect(quiz.applyMove(revealing.state, { ...open, choice: (open.choice + 1) % 4 }, ana)).toEqual({ ok: false, reason: 'not-allowed' });
    expect(quiz.applyMove(revealing.state, open, ana).ok).toBe(true);
    expect(quiz.applyMove(revealing.state, { type: 'seal', turn: 0, sealed }, zoe)).toEqual({ ok: false, reason: 'not-allowed' });
    expect(quiz.applyMove(revealing.state, { ...open, turn: 1 }, ana)).toEqual({ ok: false, reason: 'stale' });
  });

  it('never sends the same salt twice, so old answers say nothing about new ones', () => {
    const game = table(2);
    while (game.state.phase !== 'over') {
      if (game.state.phase === 'answer') for (const player of game.players) answer(game, player, true);
      game.timeUp();
    }
    const salts = movesIn(game).flatMap((move) => (move.type === 'open' ? [move.salt] : []));
    expect(salts).toHaveLength(QUESTIONS_PER_GAME * 2);
    expect(new Set(salts).size).toBe(salts.length);
    expect(quiz.result(game.state)).toMatchObject({ winners: game.players, reason: 'finished' });
  });

  it('gives nothing to someone who never opens their answer', () => {
    const game = table();
    const [ana, sam, zoe] = PEOPLE as [string, string, string];
    answer(game, ana, true);
    answer(game, sam, true);
    game.memories.delete(ana);
    answer(game, zoe, false);
    expect(game.state.phase).toBe('reveal');
    game.timeUp();
    expect(game.state).toMatchObject({ phase: 'show', scores: [0, 1, 0] });
  });

  it('shows the answer if nobody answered', () => {
    const game = table();
    game.timeUp();
    expect(game.state).toMatchObject({ phase: 'show', scores: [0, 0, 0] });
  });

  it('does not wait for someone who leaves, before or after they answer', () => {
    const [ana, sam, zoe] = PEOPLE as [string, string, string];
    const game = table();
    answer(game, ana, true);
    answer(game, sam, true);
    game.leave(zoe);
    expect(game.state).toMatchObject({ phase: 'show', scores: [1, 1, 0] });
    const second = table();
    answer(second, ana, true);
    answer(second, sam, true);
    second.memories.delete(zoe);
    const sealedByZoe = quiz.applyMove(second.state, { type: 'seal', turn: 0, sealed: 'a'.repeat(64) }, zoe);
    if (!sealedByZoe.ok) throw new Error(sealedByZoe.reason);
    expect(sealedByZoe.state.phase).toBe('reveal');
    expect(quiz.applyEvent(sealedByZoe.state, { type: 'leave', player: zoe })).toMatchObject({ ok: true, state: { phase: 'reveal' } });
  });
});
