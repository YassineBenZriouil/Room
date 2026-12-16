import { describe, expect, it } from 'vitest';
import { freeze } from '../testing';
import { draw } from './rules';
import { drawerSeat, type DrawState } from './state';
import {
  applyStroke,
  emptyDrawing,
  MAX_BATCH_POINTS,
  MAX_POINTS,
  MAX_STROKES,
  packPoints,
  replayMessages,
  strokeMessages,
  unpackPoints,
  type Drawing,
  type Stroke,
} from './strokes';

const state: DrawState = freeze({ ...draw.setup(['Ana', 'Sam', 'Zoe'], 'seed'), phase: 'draw', wordLength: 5 });
const drawer = state.players[drawerSeat(state)]!;
const other = state.players.find((player) => player !== drawer)!;

const points = (count: number) => packPoints(Array.from({ length: count }, (_, i) => ({ x: i / count, y: 1 - i / count })));
const stroke = (id: number, count = 3): Stroke => ({ id, size: 1, erase: false, points: points(count) });

function apply(drawing: Drawing, ...messages: unknown[]): Drawing {
  return messages.reduce<Drawing>((current, message) => {
    const outcome = applyStroke(state, current, message, drawer);
    if (!outcome.ok) throw new Error(outcome.reason);
    return freeze(outcome.drawing);
  }, freeze(drawing));
}
const reason = (drawing: Drawing, message: unknown, from = drawer, at = state) => {
  const outcome = applyStroke(at, drawing, message, from);
  return outcome.ok ? null : outcome.reason;
};

describe('strokes', () => {
  it('packs points into four characters each, accurate to 1 in 4096', () => {
    const original = [{ x: 0, y: 1 }, { x: 0.5, y: 0.123 }, { x: 0.999, y: 0.001 }];
    const packed = packPoints(original);
    expect(packed).toHaveLength(12);
    unpackPoints(packed).forEach((point, i) => {
      expect(Math.abs(point.x - original[i]!.x)).toBeLessThan(1 / 4096);
      expect(Math.abs(point.y - original[i]!.y)).toBeLessThan(1 / 4096);
    });
    expect(packPoints(unpackPoints(packed))).toBe(packed);
  });

  it('keeps points from outside the canvas at its edge', () => {
    expect(unpackPoints(packPoints([{ x: -5, y: 9 }, { x: NaN, y: Infinity }]))).toEqual([{ x: 0, y: 1 }, { x: 0, y: 1 }]);
  });

  it('joins batches of one stroke, and rebuilds the drawing for a late joiner', () => {
    const live = apply(emptyDrawing(0), ...strokeMessages(0, stroke(1, 700)), ...strokeMessages(0, stroke(2)));
    expect(strokeMessages(0, stroke(1, 700))).toHaveLength(3);
    expect(live.strokes).toEqual([stroke(1, 700), stroke(2)]);
    expect(apply(apply(emptyDrawing(0), ...strokeMessages(0, stroke(9))), ...replayMessages(live))).toEqual(live);
  });

  it('undoes one whole stroke at a time, and clears', () => {
    const drawing = apply(emptyDrawing(0), ...strokeMessages(0, stroke(1, 700)), ...strokeMessages(0, stroke(2)));
    const undone = apply(drawing, { type: 'undo', turn: 0 });
    expect(undone.strokes.map(({ id }) => id)).toEqual([1]);
    expect(apply(undone, { type: 'undo', turn: 0 }, { type: 'undo', turn: 0 }).strokes).toEqual([]);
    expect(apply(drawing, { type: 'clear', turn: 0 }).strokes).toEqual([]);
  });

  it('only accepts the drawer, and only for this turn', () => {
    const message = strokeMessages(0, stroke(1))[0];
    expect(reason(emptyDrawing(0), message, other)).toBe('not-your-turn');
    expect(reason(emptyDrawing(0), message, 'a stranger')).toBe('not-your-turn');
    expect(reason(emptyDrawing(0), { ...message, turn: 1 })).toBe('stale');
    expect(reason(emptyDrawing(0), message, drawer, freeze({ ...state, phase: 'over' }))).toBe('stale');
  });

  it('starts again when the turn changes', () => {
    const later = freeze({ ...state, turn: 3 });
    const outcome = applyStroke(later, apply(emptyDrawing(0), ...strokeMessages(0, stroke(1))), strokeMessages(3, stroke(1))[0], later.players[drawerSeat(later)]!);
    expect(outcome).toEqual({ ok: true, drawing: { turn: 3, strokes: [stroke(1)] } });
  });

  it('refuses malformed messages', () => {
    const good = { type: 'points', turn: 0, ...stroke(1) };
    const bad = [
      undefined, null, 7, 'clear', [], {}, { type: 'clear' }, { type: 'fill', turn: 0 },
      { ...good, id: -1 }, { ...good, id: 1.5 }, { ...good, size: 3 }, { ...good, size: '1' }, { ...good, erase: 1 },
      { ...good, points: '' }, { ...good, points: 'AAA' }, { ...good, points: 'AA!A' }, { ...good, points: 'AAAA\n' },
      { ...good, points: [0, 1] }, { ...good, points: points(MAX_BATCH_POINTS + 1) },
    ];
    for (const message of bad) expect(reason(emptyDrawing(0), message)).toBe('malformed');
    const drawing = apply(emptyDrawing(0), good);
    expect(reason(drawing, { ...good, erase: true })).toBe('malformed');
  });

  it('stops at the size limits, and undo makes room again', () => {
    const many = freeze({ turn: 0, strokes: Array.from({ length: MAX_STROKES }, (_, id) => stroke(id, 1)) });
    expect(reason(many, strokeMessages(0, stroke(MAX_STROKES))[0])).toBe('full');
    expect(reason(apply(many, { type: 'undo', turn: 0 }), strokeMessages(0, stroke(MAX_STROKES))[0])).toBeNull();
    const long = freeze({ turn: 0, strokes: [stroke(1, MAX_POINTS)] });
    expect(reason(long, strokeMessages(0, stroke(1, 1))[0])).toBe('full');
    expect(apply(emptyDrawing(0), ...replayMessages(long))).toEqual(long);
  });
});
