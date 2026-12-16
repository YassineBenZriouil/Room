// Checks for values from other browsers.

export type Fields = Readonly<Record<string, unknown>>;

export function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A whole number from `min` to `max`, both included. */
export function isWhole(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

export function isListOf<T>(
  value: unknown,
  length: number,
  isItem: (item: unknown) => item is T,
): value is readonly T[] {
  // Array.from also visits holes, which every() would skip.
  return Array.isArray(value) && value.length === length && Array.from<unknown>(value).every(isItem);
}

export const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';
export const orNull =
  <T>(isItem: (item: unknown) => item is T) =>
  (value: unknown): value is T | null =>
    value === null || isItem(value);
export const wholeIn =
  (min: number, max: number) =>
  (value: unknown): value is number =>
    isWhole(value, min, max);
/** Every entry is a whole number from 0 up to `limit`, and none repeats. */
export function isDistinct(value: unknown, length: number, limit: number): value is readonly number[] {
  return isListOf(value, length, wholeIn(0, limit - 1)) && new Set(value).size === length;
}
