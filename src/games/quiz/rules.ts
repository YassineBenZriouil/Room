import { CATALOG } from '../catalog';
import { isDistinct, isFields, isListOf, isWhole, orNull, wholeIn } from '../check';
import { createRandom } from '../random';
import { accept, activeSeats, hasSeats, isDeserted, rankByScore, refuse, seatOf, takeSeats, withoutSeat } from '../seats';
import type { Game } from '../types';
import { QUESTIONS } from './questions';
import { quizSecrets } from './secrets';
import { isHash, isSalt, OPTIONS, PHASES, QUESTIONS_PER_GAME, sealAnswer, type QuizMove, type QuizState } from './state';

const TIMES = { answer: 20_000, reveal: 5_000, show: 6_000 } as const;

/** The question on screen, with its options in this game's order. */
export function currentQuestion(state: QuizState): {
  text: string;
  options: string[];
  /** The place of the right answer, or null while people can still answer. */
  right: number | null;
} {
  const question = QUESTIONS[state.questions[state.turn]!]!;
  const order = state.orders[state.turn]!;
  return {
    text: question.text,
    options: order.map((option) => question.options[option]!),
    right: state.phase === 'show' || state.phase === 'over' ? order.indexOf(0) : null,
  };
}

const timerId = (state: QuizState) => `${state.turn}:${state.phase}`;

function showAnswer(state: QuizState): QuizState {
  const right = state.orders[state.turn]!.indexOf(0);
  const scores = state.scores.map((score, seat) => (state.answers[seat] === right ? score + 1 : score));
  return { ...state, phase: 'show', scores };
}

/** Moves on once nobody still playing has anything to send. */
function settle(state: QuizState): QuizState {
  const active = activeSeats(state);
  if (state.phase === 'answer' && active.every((seat) => state.sealed[seat] !== null)) {
    return { ...state, phase: 'reveal' };
  }
  if (state.phase === 'reveal' && active.every((seat) => state.sealed[seat] === null || state.answers[seat] !== null)) {
    return showAnswer(state);
  }
  return state;
}

function nextQuestion(state: QuizState): QuizState {
  if (state.turn + 1 >= state.questions.length) return { ...state, phase: 'over' };
  const nobody = state.players.map(() => null);
  return { ...state, turn: state.turn + 1, phase: 'answer', sealed: nobody, answers: nobody };
}

function readMove(move: unknown): QuizMove | null {
  if (!isFields(move) || !isWhole(move.turn, 0, QUESTIONS_PER_GAME - 1)) return null;
  const { type, turn, sealed, choice, salt } = move;
  if (type === 'seal') return isHash(sealed) ? { type, turn, sealed } : null;
  return type === 'open' && isWhole(choice, 0, OPTIONS - 1) && isSalt(salt) ? { type, turn, choice, salt } : null;
}

export const quiz: Game<QuizState> = {
  ...CATALOG.quiz,
  secrets: quizSecrets,

  setup(players, seed) {
    const seats = takeSeats(players, CATALOG.quiz);
    const random = createRandom(seed);
    const nobody = players.map(() => null);
    return {
      ...seats,
      scores: players.map(() => 0),
      questions: random.shuffle(QUESTIONS.map((_, index) => index)).slice(0, QUESTIONS_PER_GAME),
      orders: Array.from({ length: QUESTIONS_PER_GAME }, () => random.shuffle([0, 1, 2, 3])),
      turn: 0,
      phase: 'answer',
      sealed: nobody,
      answers: nobody,
    };
  },

  applyMove(state, input, player) {
    if (state.phase === 'over') return refuse('over');
    const seat = seatOf(state, player);
    if (seat < 0) return refuse('not-playing');
    const move = readMove(input);
    if (!move) return refuse('malformed');
    if (move.turn !== state.turn) return refuse('stale');
    if (move.type === 'seal') {
      if (state.phase !== 'answer' || state.sealed[seat] !== null) return refuse('not-allowed');
      return accept(settle({ ...state, sealed: state.sealed.with(seat, move.sealed) }));
    }
    if (
      state.phase !== 'reveal' ||
      state.answers[seat] !== null ||
      state.sealed[seat] !== sealAnswer(state, player, move.choice, move.salt)
    ) {
      return refuse('not-allowed');
    }
    return accept(settle({ ...state, answers: state.answers.with(seat, move.choice) }));
  },

  applyEvent(state, event) {
    if (state.phase === 'over') return refuse('over');
    if (event.type === 'time-up') {
      if (event.timer !== timerId(state)) return refuse('stale');
      if (state.phase === 'answer') return accept(settle({ ...state, phase: 'reveal' }));
      return accept(state.phase === 'reveal' ? showAnswer(state) : nextQuestion(state));
    }
    const seat = seatOf(state, event.player);
    if (seat < 0) return refuse('not-playing');
    const next = withoutSeat(state, seat);
    if (isDeserted(next)) return accept({ ...next, phase: 'over' });
    return accept(settle(next));
  },

  result: (state) => (state.phase === 'over' ? rankByScore(state) : null),

  timer: (state) => (state.phase === 'over' ? null : { id: timerId(state), ms: TIMES[state.phase] }),

  isState(value): value is QuizState {
    if (!hasSeats(value, CATALOG.quiz)) return false;
    const count = value.players.length;
    return (
      isListOf(value.scores, count, wholeIn(0, QUESTIONS_PER_GAME)) &&
      isDistinct(value.questions, QUESTIONS_PER_GAME, QUESTIONS.length) &&
      isListOf(value.orders, QUESTIONS_PER_GAME, (order): order is number[] => isDistinct(order, OPTIONS, OPTIONS)) &&
      isWhole(value.turn, 0, QUESTIONS_PER_GAME - 1) &&
      PHASES.some((phase) => phase === value.phase) &&
      (value.phase === 'over' || !isDeserted(value)) &&
      isListOf(value.sealed, count, orNull(isHash)) &&
      isListOf(value.answers, count, orNull(wholeIn(0, OPTIONS - 1)))
    );
  },
};
