import { expect, it } from 'vitest';
import { createRateLimit } from './limits';

it('lets a burst through, then a steady rate, for each sender', () => {
  const limit = createRateLimit(10, 3);
  expect([0, 0, 0, 0].map((now) => limit.allow('a', now))).toEqual([true, true, true, false]);
  expect(limit.allow('b', 0)).toBe(true);
  expect(limit.allow('a', 50)).toBe(false);
  expect(limit.allow('a', 100)).toBe(true);
  expect(limit.allow('a', 100)).toBe(false);
  // Waiting long never saves up more than the burst.
  expect([9e6, 9e6, 9e6, 9e6].map((now) => limit.allow('a', now))).toEqual([true, true, true, false]);
});

it('is not fooled by a clock that jumps back', () => {
  const limit = createRateLimit(10, 1);
  expect(limit.allow('a', 1000)).toBe(true);
  expect(limit.allow('a', 0)).toBe(false);
  expect(limit.allow('a', 100)).toBe(true);
});
