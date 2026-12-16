import { describe, expect, it } from 'vitest';
import { findGaps, findSurplus, isGroupReport, isReach } from './group';

describe('findGaps', () => {
  it('finds nothing in a complete group, or before anyone has told', () => {
    expect(findGaps('a', { a: ['b', 'c'], b: ['a', 'c'], c: ['a', 'b'] })).toEqual([]);
    expect(findGaps('a', { a: ['b', 'c'] })).toEqual([]);
  });

  it('finds two others without a connection, once', () => {
    expect(findGaps('a', { a: ['b', 'c'], b: ['a'], c: ['a'] })).toEqual([['b', 'c']]);
  });

  it('finds someone that others reach and I do not', () => {
    expect(findGaps('c', { c: ['a'], a: ['b', 'c'], b: ['a'] })).toEqual([['b', 'c']]);
  });
});

describe('findSurplus', () => {
  // D got in with A and B, E with C, and neither knows about the other directly.
  const lists = { a: ['b', 'c', 'd'], b: ['a', 'c', 'd'], c: ['a', 'b', 'e'] };

  it('names nobody while everyone fits', () => {
    expect(findSurplus({ a: ['b', 'c', 'd'], b: ['a'], c: ['a'], d: ['a'] }, 4)).toEqual([]);
  });

  it('names the one whom the fewest reach, the same from every view', () => {
    expect(findSurplus(lists, 4)).toEqual(['e']);
    expect(findSurplus({ ...lists, d: ['a', 'b'] }, 4)).toEqual(['e']);
    expect(findSurplus({ ...lists, e: ['c'] }, 4)).toEqual(['e']);
  });

  it('breaks a tie the same way for everyone', () => {
    const tie = { a: ['b', 'c', 'd'], b: ['a', 'c', 'e'], c: ['a', 'b'] };
    expect(findSurplus(tie, 4)).toEqual(['e']);
    expect(findSurplus({ c: ['b', 'a'], b: ['e', 'c', 'a'], a: ['d', 'c', 'b'] }, 4)).toEqual(['e']);
  });
});

describe('isReach', () => {
  it('accepts an honest message and refuses the rest', () => {
    expect(isReach({ a: ['b'], b: [] })).toBe(true);
    const many = Array.from({ length: 9 }, (_, i) => `p${i}`);
    for (const bad of [
      null, [], 'a', { a: 'b' }, { a: [1] }, { a: ['a'] }, { a: ['b', 'b'] }, { a: ['<b>'] }, { '': [] }, { a: many },
      Object.fromEntries(many.map((id) => [id, []])),
    ]) {
      expect(isReach(bad)).toBe(false);
    }
  });
});

describe('isGroupReport', () => {
  it('accepts clean names only', () => {
    expect(isGroupReport({ reach: { a: ['b'] }, names: { a: 'Ana' } })).toBe(true);
    for (const bad of [null, { reach: {} }, { reach: {}, names: [] }, { reach: {}, names: { a: ' Ana' } }, { reach: {}, names: { a: 1 } }, { reach: {}, names: {}, x: 1 }]) {
      expect(isGroupReport(bad)).toBe(false);
    }
  });
});
