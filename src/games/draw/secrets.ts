import { isDistinct, isFields, isWhole } from '../check';
import { createRandom } from '../random';
import { seatOf } from '../seats';
import type { GameSecrets, Json, SecretStep } from '../types';
import { cleanGuess, judge } from './guess';
import { drawerSeat, isDrawer, mayGuess, type DrawMove, type DrawState } from './state';
import { WORDS } from './words';

const CHOICES = 3;

/** What the drawer's browser remembers. Everyone else's memory is null. */
export type DrawMemory = {
  readonly turn: number;
  /** The three words to choose from. */
  readonly choices: readonly string[];
  /** The chosen word, or null until then. */
  readonly word: string | null;
};

/** What the person can do, as the `action` of an 'act' input. */
export type DrawAction =
  /** Drawer: take one of the three words, by its place in `choices`. */
  | { readonly type: 'choose'; readonly index: number }
  /** Drawer: give up this turn. */
  | { readonly type: 'skip' }
  /** Guesser. Check it with `cleanGuess` first to tell the person what is wrong. */
  | { readonly type: 'guess'; readonly text: string };

/** Reads the memory kept by the browser. Null unless it belongs to this turn. */
export function readDrawMemory(state: DrawState, memory: unknown): DrawMemory | null {
  if (!isFields(memory) || memory.turn !== state.turn || !Array.isArray(memory.choices)) return null;
  const { choices, word } = memory;
  const places = choices.map((choice) => WORDS.indexOf(choice as string));
  if (!isDistinct(places, CHOICES, WORDS.length)) return null;
  if (word !== null && !choices.includes(word)) return null;
  return { turn: state.turn, choices: places.map((place) => WORDS[place]!), word: word as string | null };
}

function offerWords(state: DrawState, secret: string): DrawMemory {
  const unused = WORDS.filter((word) => !state.pastWords.includes(word));
  const choices = createRandom(JSON.stringify(['words', secret, state.turn])).shuffle(unused).slice(0, CHOICES);
  return { turn: state.turn, choices, word: null };
}

const send = (memory: Json, ...moves: DrawMove[]): SecretStep => ({ memory, moves, messages: [] });

export const drawSecrets: GameSecrets<DrawState> = {
  step(state, me, memory, secret, input) {
    if (!isDrawer(state, me)) {
      if (input.type !== 'act' || !isFields(input.action) || input.action.type !== 'guess') return send(null);
      const text = cleanGuess(input.action.text);
      if (text === null || !mayGuess(state, seatOf(state, me))) return send(null);
      // Straight to the drawer. The host may be guessing too, so it must not see this.
      const to = state.players[drawerSeat(state)]!;
      return { memory: null, moves: [], messages: [{ to, message: { type: 'guess', turn: state.turn, text } }] };
    }

    const { turn, phase } = state;
    const mine = readDrawMemory(state, memory) ?? (phase === 'choose' ? offerWords(state, secret) : null);

    if (input.type === 'message') {
      const { from, message } = input;
      const seat = seatOf(state, from);
      if (!mine?.word || !isFields(message) || message.type !== 'guess' || message.turn !== turn) return send(mine);
      const guess = cleanGuess(message.text);
      if (guess === null || !mayGuess(state, seat)) return send(mine);
      const verdict = judge(mine.word, guess);
      return send(mine, { type: 'verdict', turn, seat, verdict, text: verdict === 'wrong' ? guess : null });
    }

    if (input.type === 'act') {
      if (!isFields(input.action)) return send(mine);
      const { type, index } = input.action;
      if (type === 'skip' && phase !== 'reveal') return send(mine, { type: 'skip', turn });
      if (type !== 'choose' || phase !== 'choose' || !mine || mine.word || !isWhole(index, 0, CHOICES - 1)) {
        return send(mine);
      }
      const word = mine.choices[index]!;
      return send({ ...mine, word }, { type: 'choose', turn, length: word.length });
    }

    // The state changed or the page loaded: send whatever the host does not have yet.
    if (phase === 'choose') return mine?.word ? send(mine, { type: 'choose', turn, length: mine.word.length }) : send(mine);
    // Without the word nobody can check the guesses, so the turn cannot go on.
    if (phase === 'draw') return mine?.word ? send(mine) : send(mine, { type: 'skip', turn });
    if (mine?.word && state.word === null && state.wordLength !== null) {
      return send(mine, { type: 'reveal', turn, word: mine.word });
    }
    return send(mine);
  },
};
