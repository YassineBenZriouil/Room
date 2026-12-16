import { isFields, isWhole } from '../check';
import { seatOf } from '../seats';
import { sha256 } from '../sha256';
import type { GameSecrets, Json, SecretStep } from '../types';
import { OPTIONS, sealAnswer, type QuizMove, type QuizState } from './state';

/** This person's answer to the current question. Null until they choose. */
export type QuizMemory = { readonly turn: number; readonly choice: number };

/** The `action` of an 'act' input. `choice` is a place on screen, 0 to 3. The first answer counts. */
export type QuizAction = { readonly type: 'answer'; readonly choice: number };

/** Reads the memory kept by the browser. Null unless it belongs to this question. */
export function readQuizMemory(state: QuizState, memory: unknown): QuizMemory | null {
  if (!isFields(memory) || memory.turn !== state.turn || !isWhole(memory.choice, 0, OPTIONS - 1)) return null;
  return { turn: state.turn, choice: memory.choice };
}

const send = (memory: Json, ...moves: QuizMove[]): SecretStep => ({ memory, moves, messages: [] });

export const quizSecrets: GameSecrets<QuizState> = {
  step(state, me, memory, secret, input) {
    const seat = seatOf(state, me);
    if (seat < 0) return send(null);
    const { turn, phase } = state;
    let mine = readQuizMemory(state, memory);
    if (input.type === 'message') return send(mine);
    if (input.type === 'act' && !mine && phase === 'answer') {
      const { action } = input;
      if (!isFields(action) || action.type !== 'answer' || !isWhole(action.choice, 0, OPTIONS - 1)) return send(null);
      mine = { turn, choice: action.choice };
    }
    if (!mine) return send(null);

    // Hashed, so that salts already sent say nothing about the secret or the next salt.
    const salt = sha256(JSON.stringify(['salt', secret, state.questions, turn])).slice(0, 32);
    if (phase === 'answer' && state.sealed[seat] === null) {
      return send(mine, { type: 'seal', turn, sealed: sealAnswer(state, me, mine.choice, salt) });
    }
    if (phase === 'reveal' && state.sealed[seat] !== null && state.answers[seat] === null) {
      return send(mine, { type: 'open', turn, choice: mine.choice, salt });
    }
    return send(mine);
  },
};
