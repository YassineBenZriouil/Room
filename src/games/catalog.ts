import type { GameInfo } from './types';

/** What a game picker needs. Kept apart from the rules, so listing games does not load them. */
export const CATALOG = {
  connect4: { id: 'connect4', name: 'Connect 4', minPlayers: 2, maxPlayers: 2 },
  dots: { id: 'dots', name: 'Dots and Boxes', minPlayers: 2, maxPlayers: 4 },
  draw: { id: 'draw', name: 'Draw and guess', minPlayers: 2, maxPlayers: 4 },
  quiz: { id: 'quiz', name: 'Quick quiz', minPlayers: 2, maxPlayers: 4 },
} as const satisfies Record<string, GameInfo>;

export type GameId = keyof typeof CATALOG;
