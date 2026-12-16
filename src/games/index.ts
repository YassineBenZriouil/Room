import { CATALOG, type GameId } from './catalog';
import type { Game, GameInfo } from './types';

export type { GameId } from './catalog';
export type * from './types';

export const GAMES: readonly (GameInfo & { readonly id: GameId })[] = Object.values(CATALOG);

const LOADERS: Record<GameId, () => Promise<Game>> = {
  connect4: () => import('./connect4/rules').then((module) => module.connect4),
  dots: () => import('./dots/rules').then((module) => module.dots),
  draw: () => import('./draw/rules').then((module) => module.draw),
  quiz: () => import('./quiz/rules').then((module) => module.quiz),
};

/** For game IDs from other people. */
export function isGameId(value: unknown): value is GameId {
  return typeof value === 'string' && Object.hasOwn(CATALOG, value);
}

/** Downloads a game's rules the first time it is chosen. Rejects if the download fails. */
export function loadGame(id: GameId): Promise<Game> {
  return LOADERS[id]();
}

export function fitsPlayers(info: GameInfo, count: number): boolean {
  return count >= info.minPlayers && count <= info.maxPlayers;
}
