import { seatOf, type Seats } from '../seats';
import type { PlayerId } from '../types';

/** Enough for a person, fewer than the words of any one length. */
export const MAX_TRIES = 15;

export const PHASES = ['choose', 'draw', 'reveal', 'over'] as const;
export const ENDINGS = ['all-guessed', 'time', 'not-chosen', 'skipped', 'drawer-left'] as const;
export const VERDICTS = ['right', 'close', 'wrong'] as const;

export type Verdict = (typeof VERDICTS)[number];
export type TurnEnding = (typeof ENDINGS)[number];

export type FeedEntry = {
  readonly seat: number;
  readonly verdict: Verdict;
  /** Only for wrong guesses. A right or close one would help the others. */
  readonly text: string | null;
};

export type DrawState = Seats & {
  readonly scores: readonly number[];
  /** Seats in drawing order. */
  readonly order: readonly number[];
  readonly rounds: number;
  /** Counts up through the whole game. Each person draws once per round. */
  readonly turn: number;
  readonly phase: (typeof PHASES)[number];
  /** Known once the drawer has chosen. The word itself is not here until the turn is over. */
  readonly wordLength: number | null;
  /** Seats that guessed the word this turn, first to last. */
  readonly guessed: readonly number[];
  /** Guesses used this turn, by seat. */
  readonly tries: readonly number[];
  /** This turn's latest guesses, oldest first. */
  readonly feed: readonly FeedEntry[];
  /** How the turn ended, in the 'reveal' phase. */
  readonly ending: TurnEnding | null;
  /** This turn's word, once the turn is over and the drawer has shown it. */
  readonly word: string | null;
  /** Words shown after earlier turns, so they are not offered again. */
  readonly pastWords: readonly string[];
};

/** Only the drawer sends moves. Guesses go straight to the drawer, see `secrets.ts`. */
export type DrawMove =
  | { readonly type: 'choose'; readonly turn: number; readonly length: number }
  | { readonly type: 'verdict'; readonly turn: number; readonly seat: number; readonly verdict: Verdict; readonly text: string | null }
  | { readonly type: 'skip'; readonly turn: number }
  | { readonly type: 'reveal'; readonly turn: number; readonly word: string };

export const drawerSeat = (state: DrawState): number => state.order[state.turn % state.order.length] ?? -1;
export const isDrawer = (state: DrawState, player: PlayerId): boolean =>
  state.phase !== 'over' && seatOf(state, player) === drawerSeat(state) && seatOf(state, player) >= 0;

/** Whether this seat may guess now: not the drawer, not already right, and with tries left. */
export const mayGuess = (state: DrawState, seat: number): boolean =>
  state.phase === 'draw' &&
  state.left[seat] === false &&
  seat !== drawerSeat(state) &&
  !state.guessed.includes(seat) &&
  (state.tries[seat] ?? MAX_TRIES) < MAX_TRIES;
