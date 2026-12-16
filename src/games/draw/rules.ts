import { CATALOG } from '../catalog';
import { isDistinct, isFields, isListOf, isWhole, orNull, wholeIn } from '../check';
import { createRandom } from '../random';
import { accept, activeSeats, hasSeats, isDeserted, rankByScore, refuse, seatOf, takeSeats, withoutSeat } from '../seats';
import type { Game } from '../types';
import { cleanGuess } from './guess';
import { drawSecrets } from './secrets';
import {
  drawerSeat,
  ENDINGS,
  MAX_TRIES,
  mayGuess,
  PHASES,
  VERDICTS,
  type DrawMove,
  type DrawState,
  type FeedEntry,
  type TurnEnding,
  type Verdict,
} from './state';
import { WORDS } from './words';

const FEED_LENGTH = 20;
const TIMES = { choose: 15_000, draw: 80_000, reveal: 6_000 } as const;

const LENGTHS: ReadonlySet<unknown> = new Set(WORDS.map((word) => word.length));
const KNOWN_WORDS: ReadonlySet<unknown> = new Set(WORDS);

const totalTurns = (state: DrawState) => state.order.length * state.rounds;

const endTurn = (state: DrawState, ending: TurnEnding): DrawState => ({ ...state, phase: 'reveal', ending });

/** Ends the turn early if nobody is left to guess. */
function endIfAllGuessed(state: DrawState): DrawState {
  const waiting = activeSeats(state).some((seat) => seat !== drawerSeat(state) && !state.guessed.includes(seat));
  return waiting ? state : endTurn(state, 'all-guessed');
}

function nextTurn(state: DrawState): DrawState {
  const pastWords = state.word === null ? state.pastWords : [...state.pastWords, state.word];
  for (let turn = state.turn + 1; turn < totalTurns(state); turn++) {
    if (state.left[state.order[turn % state.order.length]!]) continue;
    return {
      ...state,
      turn,
      phase: 'choose',
      wordLength: null,
      guessed: [],
      tries: state.players.map(() => 0),
      feed: [],
      ending: null,
      word: null,
      pastWords,
    };
  }
  return { ...state, phase: 'over' };
}

/** Three points for the first right guess, two for the second, one after that, and one each time for the drawer. */
function scoreGuess(state: DrawState, seat: number): DrawState {
  const drawer = drawerSeat(state);
  const points = Math.max(1, 3 - state.guessed.length);
  const scores = state.scores.map((score, each) => score + (each === seat ? points : each === drawer ? 1 : 0));
  return endIfAllGuessed({ ...state, scores, guessed: [...state.guessed, seat] });
}

const timerId = (state: DrawState) => `${state.turn}:${state.phase}`;

const isVerdict = (value: unknown): value is Verdict => VERDICTS.some((verdict) => verdict === value);
/** Only a wrong guess carries text. */
const isGuessText = (verdict: Verdict, text: unknown): text is string | null =>
  verdict === 'wrong' ? typeof text === 'string' && cleanGuess(text) === text : text === null;

function readMove(move: unknown, seats: number): DrawMove | null {
  if (!isFields(move)) return null;
  const { type, turn, length, seat, verdict, text, word } = move;
  if (!isWhole(turn, 0, 1000)) return null;
  if (type === 'skip') return { type, turn };
  if (type === 'choose') return typeof length === 'number' && LENGTHS.has(length) ? { type, turn, length } : null;
  if (type === 'reveal') return typeof word === 'string' && KNOWN_WORDS.has(word) ? { type, turn, word } : null;
  if (type !== 'verdict' || !isWhole(seat, 0, seats - 1) || !isVerdict(verdict)) return null;
  return isGuessText(verdict, text) ? { type, turn, seat, verdict, text } : null;
}

export const draw: Game<DrawState> = {
  ...CATALOG.draw,
  secrets: drawSecrets,

  /** The seed only decides who draws when. Words come from each drawer's own secret. */
  setup(players, seed) {
    const seats = takeSeats(players, CATALOG.draw);
    return {
      ...seats,
      scores: players.map(() => 0),
      order: createRandom(seed).shuffle(players.map((_, seat) => seat)),
      rounds: players.length === 2 ? 3 : 2,
      turn: 0,
      phase: 'choose',
      wordLength: null,
      guessed: [],
      tries: players.map(() => 0),
      feed: [],
      ending: null,
      word: null,
      pastWords: [],
    };
  },

  applyMove(state, input, player) {
    if (state.phase === 'over') return refuse('over');
    const seat = seatOf(state, player);
    if (seat < 0) return refuse('not-playing');
    const move = readMove(input, state.players.length);
    if (!move) return refuse('malformed');
    if (move.turn !== state.turn) return refuse('stale');
    if (seat !== drawerSeat(state)) return refuse('not-your-turn');
    switch (move.type) {
      case 'choose':
        if (state.phase !== 'choose') return refuse('not-allowed');
        return accept({ ...state, phase: 'draw', wordLength: move.length });
      case 'skip':
        if (state.phase === 'reveal') return refuse('not-allowed');
        return accept(endTurn(state, 'skipped'));
      case 'reveal':
        if (state.phase !== 'reveal' || state.word !== null || move.word.length !== state.wordLength) {
          return refuse('not-allowed');
        }
        return accept({ ...state, word: move.word });
      case 'verdict': {
        if (!mayGuess(state, move.seat)) return refuse('not-allowed');
        const entry: FeedEntry = { seat: move.seat, verdict: move.verdict, text: move.text };
        const next: DrawState = {
          ...state,
          tries: state.tries.with(move.seat, (state.tries[move.seat] ?? 0) + 1),
          feed: [...state.feed, entry].slice(-FEED_LENGTH),
        };
        return accept(move.verdict === 'right' ? scoreGuess(next, move.seat) : next);
      }
    }
  },

  applyEvent(state, event) {
    if (state.phase === 'over') return refuse('over');
    if (event.type === 'time-up') {
      if (event.timer !== timerId(state)) return refuse('stale');
      if (state.phase === 'choose') return accept(endTurn(state, 'not-chosen'));
      if (state.phase === 'draw') return accept(endTurn(state, 'time'));
      return accept(nextTurn(state));
    }
    const seat = seatOf(state, event.player);
    if (seat < 0) return refuse('not-playing');
    const next = withoutSeat(state, seat);
    if (isDeserted(next)) return accept({ ...next, phase: 'over' });
    if (state.phase === 'reveal') return accept(next);
    if (seat === drawerSeat(state)) return accept(endTurn(next, 'drawer-left'));
    return accept(state.phase === 'draw' ? endIfAllGuessed(next) : next);
  },

  result: (state) => (state.phase === 'over' ? rankByScore(state) : null),

  timer: (state) => (state.phase === 'over' ? null : { id: timerId(state), ms: TIMES[state.phase] }),

  isState(value): value is DrawState {
    if (!hasSeats(value, CATALOG.draw)) return false;
    const count = value.players.length;
    const { scores, order, rounds, turn, phase, wordLength, guessed, tries, feed, ending, word, pastWords } = value;
    return (
      isListOf(scores, count, wholeIn(0, 1000)) &&
      isDistinct(order, count, count) &&
      isWhole(rounds, 1, 3) &&
      isWhole(turn, 0, count * rounds - 1) &&
      PHASES.some((each) => each === phase) &&
      (phase === 'over' || !isDeserted(value)) &&
      // Waiting for someone who left is pointless: leaving ends the turn.
      (phase === 'over' || phase === 'reveal' || value.left[order[turn % count]!] === false) &&
      (wordLength === null ? phase !== 'draw' : LENGTHS.has(wordLength)) &&
      Array.isArray(guessed) &&
      guessed.length < count &&
      isDistinct(guessed, guessed.length, count) &&
      isListOf(tries, count, wholeIn(0, MAX_TRIES)) &&
      Array.isArray(feed) &&
      feed.length <= FEED_LENGTH &&
      isListOf(
        feed,
        feed.length,
        (entry): entry is FeedEntry =>
          isFields(entry) &&
          isWhole(entry.seat, 0, count - 1) &&
          isVerdict(entry.verdict) &&
          isGuessText(entry.verdict, entry.text),
      ) &&
      orNull((each): each is TurnEnding => ENDINGS.some((known) => known === each))(ending) &&
      (word === null || KNOWN_WORDS.has(word)) &&
      Array.isArray(pastWords) &&
      pastWords.length <= count * rounds &&
      pastWords.every((each) => KNOWN_WORDS.has(each))
    );
  },
};
