// Who can reach whom. Trystero connects each pair on its own, so when people join at the same
// moment a group can end up incomplete, or two people can each get the last place at different
// people. Everyone tells the others who they reach; these rules read the answers. Pure.

import { isCleanName } from '../room/name';

/** Person id to the ids of the people they have a working connection to. */
export type Reach = Readonly<Record<string, readonly string[]>>;

/** More than any room can hold, so an honest message always fits. */
const MAX_IDS = 8;

const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9A-Za-z-]{1,64}$/.test(value);
const isIds = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length <= MAX_IDS && value.every(isId) && new Set(value).size === value.length;

/** Checks a message from another person. */
export function isReach(value: unknown): value is Reach {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  return entries.length <= MAX_IDS && entries.every(([id, ids]) => isId(id) && isIds(ids) && !ids.includes(id));
}

/** What people tell each other. The names are for those who do not reach someone themselves. */
export interface GroupReport {
  reach: Reach;
  names: Readonly<Record<string, string>>;
}

export function isGroupReport(value: unknown): value is GroupReport {
  if (typeof value !== 'object' || value === null || Object.keys(value).length !== 2) return false;
  if (!('reach' in value) || !('names' in value) || !isReach(value.reach)) return false;
  const { names } = value;
  if (typeof names !== 'object' || names === null || Array.isArray(names)) return false;
  const entries = Object.entries(names);
  return entries.length <= MAX_IDS && entries.every(([id, name]) => isId(id) && isCleanName(name));
}

export type Pair = readonly [string, string];

const pairOf = (a: string, b: string): Pair => (a < b ? [a, b] : [b, a]);

/**
 * Pairs who are both in the room and have no connection, as far as I can tell.
 * @param reach My own list and the latest list of each person I reach.
 */
export function findGaps(self: string, reach: Reach): Pair[] {
  const mine = reach[self] ?? [];
  const gaps = new Map<string, Pair>();
  const add = (pair: Pair) => gaps.set(pair.join(), pair);
  for (const a of mine) {
    const theirs = reach[a];
    // Nothing heard from them yet.
    if (!theirs) continue;
    for (const b of mine) {
      if (a !== b && !theirs.includes(b)) add(pairOf(a, b));
    }
    for (const b of theirs) {
      if (b !== self && !mine.includes(b)) add(pairOf(self, b));
    }
  }
  return [...gaps.values()];
}

/**
 * Who has to go when more people got in than fit: whoever the fewest others reach. Everyone works
 * this out from the same lists, so they agree.
 */
export function findSurplus(reach: Reach, places: number): string[] {
  const reachedBy = new Map<string, number>();
  for (const id of Object.keys(reach)) reachedBy.set(id, reachedBy.get(id) ?? 0);
  for (const ids of Object.values(reach)) for (const id of ids) reachedBy.set(id, (reachedBy.get(id) ?? 0) + 1);
  return [...reachedBy]
    .sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1))
    .slice(places)
    .map(([id]) => id);
}
