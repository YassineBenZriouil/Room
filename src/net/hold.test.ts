import { describe, expect, it } from 'vitest';
import { createRoster, HOLD_MS, type Present } from './hold';

const here = (id: string, name: string | null = id, quiet = false): Present => ({ id, name, quiet });
const ids = (list: readonly { id: string }[]) => list.map(({ id }) => id);

describe('the roster', () => {
  it('holds someone who vanished, with name and place, and gives both back on return', () => {
    const roster = createRoster(3);
    roster.update([here('ana'), here('sam')], 0);
    const held = roster.update([here('sam')], 1_000);
    expect(held).toEqual([
      { id: 'ana', name: 'ana', since: 1_000 },
      { id: 'sam', name: 'sam', since: null },
    ]);
    // The name may arrive a moment after the person.
    expect(roster.update([here('sam'), here('ana', null)], 20_000)[0]).toEqual({ id: 'ana', name: 'ana', since: null });
  });

  it('lets go after the hold time, counted from the first silence', () => {
    const roster = createRoster(3);
    roster.update([here('ana', 'ana', true)], 0);
    expect(roster.update([], 10_000)[0]?.since).toBe(0);
    expect(ids(roster.update([], HOLD_MS - 1))).toEqual(['ana']);
    expect(roster.update([], HOLD_MS)).toEqual([]);
    roster.update([here('sam')], HOLD_MS + 1);
    expect(ids(roster.update([here('sam'), here('ana')], HOLD_MS + 2))).toEqual(['ana', 'sam']);
  });

  it('never drops someone who is quiet but still connected', () => {
    const roster = createRoster(3);
    roster.update([here('ana', 'ana', true)], 0);
    expect(ids(roster.update([here('ana', 'ana', true)], HOLD_MS * 2))).toEqual(['ana']);
  });

  it('removes a person at once after a goodbye', () => {
    const roster = createRoster(3);
    roster.update([here('ana')], 0);
    roster.forget('ana');
    expect(roster.update([], 1)).toEqual([]);
  });

  it('gives a held place to a newcomer only when the room needs it, longest away first', () => {
    const roster = createRoster(3);
    roster.update([here('ana'), here('sam'), here('lea')], 0);
    roster.update([here('sam'), here('lea')], 1_000);
    roster.update([here('lea')], 2_000);
    expect(ids(roster.update([here('lea'), here('max')], 3_000))).toEqual(['sam', 'lea', 'max']);
  });
});
