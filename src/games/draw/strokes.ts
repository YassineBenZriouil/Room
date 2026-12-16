import { isFields, isWhole } from '../check';
import { seatOf } from '../seats';
import type { PlayerId } from '../types';
import { drawerSeat, type DrawState } from './state';

// The drawing is not part of shared state, which is too small for it. The drawer sends these
// messages to everyone in the room, and every browser keeps its own copy of the drawing.

/** 0 to 1 across the canvas, and 0 to 1 down it. Every browser must use the same canvas shape. */
export type Point = { readonly x: number; readonly y: number };

export type Stroke = {
  /** A new stroke needs a different ID from the one before it, also after the page reloads. */
  readonly id: number;
  /** 0 is the thinnest. The UI decides the width, as a share of the canvas. */
  readonly size: number;
  readonly erase: boolean;
  /** See `packPoints`. */
  readonly points: string;
};

export type Drawing = { readonly turn: number; readonly strokes: readonly Stroke[] };

export type StrokeMessage =
  /** Adds to the last stroke if the ID is the same, and starts a new one if not. */
  | ({ readonly type: 'points'; readonly turn: number } & Stroke)
  /** Removes the last stroke. */
  | { readonly type: 'undo'; readonly turn: number }
  | { readonly type: 'clear'; readonly turn: number };

export const PEN_SIZES = 3;
/** At most this many points in one message: about 1 KB. */
export const MAX_BATCH_POINTS = 256;
export const MAX_STROKES = 500;
/** In the whole drawing: about 80 KB. */
export const MAX_POINTS = 20_000;

const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const STEPS = DIGITS.length ** 2 - 1;
const POINT_CHARS = 4;
const PACKED = /^(?:[A-Za-z0-9_-]{4})+$/;

function packNumber(value: number): string {
  const step = Math.round(Math.min(1, Math.max(0, value || 0)) * STEPS);
  return DIGITS[Math.floor(step / DIGITS.length)]! + DIGITS[step % DIGITS.length]!;
}

/** Four characters per point: x then y, each rounded to one of 4096 steps. */
export const packPoints = (points: readonly Point[]): string =>
  points.map(({ x, y }) => packNumber(x) + packNumber(y)).join('');

export function unpackPoints(packed: string): Point[] {
  const read = (at: number) =>
    (DIGITS.indexOf(packed.charAt(at)) * DIGITS.length + DIGITS.indexOf(packed.charAt(at + 1))) / STEPS;
  return Array.from({ length: Math.floor(packed.length / POINT_CHARS) }, (_, i) => ({
    x: read(i * POINT_CHARS),
    y: read(i * POINT_CHARS + 2),
  }));
}

/** Splits a stroke, or a new part of one, into messages that are small enough to send. */
export function strokeMessages(turn: number, stroke: Stroke): StrokeMessage[] {
  const size = MAX_BATCH_POINTS * POINT_CHARS;
  return Array.from({ length: Math.ceil(stroke.points.length / size) }, (_, i) => ({
    type: 'points',
    turn,
    ...stroke,
    points: stroke.points.slice(i * size, (i + 1) * size),
  }));
}

/** The whole drawing as messages, for someone who joins late. Starts by clearing their copy. */
export const replayMessages = (drawing: Drawing): StrokeMessage[] => [
  { type: 'clear', turn: drawing.turn },
  ...drawing.strokes.flatMap((stroke) => strokeMessages(drawing.turn, stroke)),
];

export const emptyDrawing = (turn: number): Drawing => ({ turn, strokes: [] });

export type DrawingOutcome =
  | { readonly ok: true; readonly drawing: Drawing }
  /** 'full': the drawing has reached its size limit. */
  | { readonly ok: false; readonly reason: 'malformed' | 'stale' | 'not-your-turn' | 'full' };

const refuse = (reason: Extract<DrawingOutcome, { ok: false }>['reason']): DrawingOutcome => ({ ok: false, reason });

function addPoints(drawing: Drawing, stroke: Stroke): DrawingOutcome {
  const { turn, strokes } = drawing;
  const used = strokes.reduce((sum, each) => sum + each.points.length, 0);
  if (used + stroke.points.length > MAX_POINTS * POINT_CHARS) return refuse('full');
  const last = strokes.at(-1);
  if (last?.id === stroke.id) {
    if (last.size !== stroke.size || last.erase !== stroke.erase) return refuse('malformed');
    const longer = { ...last, points: last.points + stroke.points };
    return { ok: true, drawing: { turn, strokes: [...strokes.slice(0, -1), longer] } };
  }
  if (strokes.length >= MAX_STROKES) return refuse('full');
  return { ok: true, drawing: { turn, strokes: [...strokes, stroke] } };
}

/**
 * Applies a message from anyone, including the drawer's own, so that every copy stays the same.
 * It starts a new drawing by itself when the turn has changed.
 */
export function applyStroke(state: DrawState, drawing: Drawing, message: unknown, from: PlayerId): DrawingOutcome {
  if (!isFields(message)) return refuse('malformed');
  const { type, turn, id, size, erase, points } = message;
  if (typeof turn !== 'number') return refuse('malformed');
  // The phase is not checked: strokes can arrive just before the news that a word was chosen, and
  // someone who joins after the turn has ended still needs the drawing.
  if (turn !== state.turn || state.phase === 'over') return refuse('stale');
  if (seatOf(state, from) !== drawerSeat(state)) return refuse('not-your-turn');
  const current = drawing.turn === turn ? drawing : emptyDrawing(turn);
  if (type === 'clear') return { ok: true, drawing: emptyDrawing(turn) };
  if (type === 'undo') return { ok: true, drawing: { turn, strokes: current.strokes.slice(0, -1) } };
  if (
    type !== 'points' ||
    !isWhole(id, 0, Number.MAX_SAFE_INTEGER) ||
    !isWhole(size, 0, PEN_SIZES - 1) ||
    typeof erase !== 'boolean' ||
    typeof points !== 'string' ||
    points.length > MAX_BATCH_POINTS * POINT_CHARS ||
    !PACKED.test(points)
  ) {
    return refuse('malformed');
  }
  return addPoints(current, { id, size, erase, points });
}
