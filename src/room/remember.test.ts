import { expect, it } from 'vitest';
import { keepNewest } from './remember';

it('keeps only the newest entries', () => {
  const entries = new Map([['a', 1], ['b', 2], ['c', 3]]);
  keepNewest(entries, 2);
  expect([...entries.keys()]).toEqual(['b', 'c']);
});
