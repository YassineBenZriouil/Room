import type { Seats } from '../seats';
import { sha256 } from '../sha256';
import type { PlayerId } from '../types';

export const QUESTIONS_PER_GAME = 10;
export const OPTIONS = 4;

/**
 * 'answer': everyone chooses, and shared state gets only a sealed answer (a salted hash).
 * 'reveal': no more answers are taken, and each browser opens its own. Takes a moment.
 * 'show': the right answer and everyone's choices are on screen.
 */
export const PHASES = ['answer', 'reveal', 'show', 'over'] as const;

export type QuizState = Seats & {
  /** Right answers, by seat. */
  readonly scores: readonly number[];
  /** Indexes into QUESTIONS. */
  readonly questions: readonly number[];
  /** For each question, which original option is shown in each place. */
  readonly orders: readonly (readonly number[])[];
  /** The question being played, counting from 0. */
  readonly turn: number;
  readonly phase: (typeof PHASES)[number];
  /** By seat: the sealed answer, or null if there is none yet. Shows who has answered, not what. */
  readonly sealed: readonly (string | null)[];
  /** By seat: the place that was chosen, once opened. */
  readonly answers: readonly (number | null)[];
};

export type QuizMove =
  | { readonly type: 'seal'; readonly turn: number; readonly sealed: string }
  | { readonly type: 'open'; readonly turn: number; readonly choice: number; readonly salt: string };

export const isHash = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
export const isSalt = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{32}$/.test(value);

/** The player is part of the hash, so copying someone's sealed answer is useless. */
export function sealAnswer(state: QuizState, player: PlayerId, choice: number, salt: string): string {
  return sha256(JSON.stringify(['answer', state.questions, state.turn, player, choice, salt]));
}
