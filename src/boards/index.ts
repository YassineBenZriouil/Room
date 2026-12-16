import type { ComponentType } from 'react';
import type { GameId, Json } from '../games';
import type { Drawing, StrokeMessage } from '../games/draw/strokes';
import type { BoardProps } from './types';

/** What the table gives to any board. Only the draw board uses the last two. */
export interface AnyBoardProps extends BoardProps<Json, Json> {
  readonly drawing: Drawing | null;
  readonly onStroke: (message: StrokeMessage) => void;
}

export type AnyBoard = ComponentType<AnyBoardProps>;

const LOADERS: Record<GameId, () => Promise<{ default: unknown }>> = {
  connect4: () => import('./connect4'),
  dots: () => import('./dots'),
  draw: () => import('./draw'),
  quiz: () => import('./quiz'),
};

/**
 * Downloads a board the first time its game is chosen. Each board has its own state type, and the
 * table checks the state with the same game's rules before it reaches the board.
 */
export const loadBoard = (id: GameId): Promise<AnyBoard> => LOADERS[id]().then((module) => module.default as AnyBoard);
