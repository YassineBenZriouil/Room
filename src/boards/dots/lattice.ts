// The board as a lattice of half steps: dots on even rows and columns, boxes on odd ones, and a
// line wherever one is even and the other is odd. This keeps drawing, labels and arrow keys simple.
import { acrossLine, downLine, LINES, SIZE } from '../../games/dots/rules';

export type Spot = {
  readonly line: number;
  /** Lattice position, 0 to 2 * SIZE. */
  readonly row: number;
  readonly column: number;
  readonly across: boolean;
  /** The boxes on each side: above and below, or left and right. Null at the edge of the board. */
  readonly boxes: readonly [number | null, number | null];
};

const boxAt = (row: number, column: number): number | null =>
  row < 0 || row >= SIZE || column < 0 || column >= SIZE ? null : row * SIZE + column;

const ROWS: readonly (readonly Spot[])[] = Array.from({ length: 2 * SIZE + 1 }, (_, row) => {
  const across = row % 2 === 0;
  const y = Math.floor(row / 2);
  return Array.from({ length: across ? SIZE : SIZE + 1 }, (_, x): Spot => ({
    line: across ? acrossLine(y, x) : downLine(y, x),
    row,
    column: across ? 2 * x + 1 : 2 * x,
    across,
    boxes: across ? [boxAt(y - 1, x), boxAt(y, x)] : [boxAt(y, x - 1), boxAt(y, x)],
  }));
});

/** Every line from the top left to the bottom right, which is also the reading order. */
export const SPOTS: readonly Spot[] = ROWS.flat();

const BY_LINE: ReadonlyMap<number, Spot> = new Map(SPOTS.map((spot) => [spot.line, spot]));
export const spotOf = (line: number): Spot => BY_LINE.get(line)!;

/** Where a key leads from a line, or null if it is not a key for moving. Stops at the edges. */
export function lineAfterKey(line: number, key: string): number | null {
  const { row, column } = spotOf(line);
  const lines = ROWS[row]!;
  const index = lines.findIndex((spot) => spot.line === line);
  const inRow = (to: number) => lines[Math.min(lines.length - 1, Math.max(0, to))]!.line;
  // The row above or below holds the other kind of line, half a step to the side. Going to the left
  // side of a box and back to the right from there keeps Up and Down inside one column of boxes.
  const side = row % 2 === 0 ? -1 : 1;
  const toRow = (to: number) => {
    const next = (step: number) => ROWS[to]?.find((spot) => spot.column === column + step)?.line;
    return next(side) ?? next(-side) ?? line;
  };
  switch (key) {
    case 'ArrowLeft':
      return inRow(index - 1);
    case 'ArrowRight':
      return inRow(index + 1);
    case 'ArrowUp':
      return toRow(row - 1);
    case 'ArrowDown':
      return toRow(row + 1);
    case 'Home':
      return inRow(0);
    case 'End':
      return inRow(LINES);
    default:
      return null;
  }
}
