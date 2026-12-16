import { describe, expect, it } from 'vitest';
import { deriveStatus, RELAY_TIMEOUT_MS, wasTurnedAway, type RoomFacts, isOver } from './status';

const base: RoomFacts = {
  ended: null,
  broken: null,
  otherCount: 0,
  heldCount: 0,
  blockedCount: 0,
  online: true,
  relayOpen: false,
  relayFailed: false,
  msWithoutRelay: 0,
};

describe('deriveStatus', () => {
  it.each<[string, Partial<RoomFacts>, string, string | null]>([
    ['no relay yet', {}, 'joining', null],
    ['just before the limit', { msWithoutRelay: RELAY_TIMEOUT_MS - 1 }, 'joining', null],
    ['a relay is open', { relayOpen: true }, 'waiting', null],
    ['someone is connected', { relayOpen: true, otherCount: 1 }, 'connected', null],
    ['connected without relays', { otherCount: 1, relayFailed: true, msWithoutRelay: 60_000 }, 'connected', null],
    ['connected while the browser says offline', { otherCount: 1, online: false }, 'connected', null],
    ['everyone dropped', { relayOpen: true, heldCount: 2 }, 'reconnecting', null],
    ['I dropped', { heldCount: 1, online: false, msWithoutRelay: 60_000 }, 'reconnecting', 'offline'],
    ['one of two dropped', { otherCount: 1, heldCount: 1 }, 'connected', null],
    ['full', { ended: 'full', relayOpen: true }, 'full', null],
    ['every relay failed', { relayFailed: true }, 'unavailable', 'relays'],
    ['offline', { online: false }, 'unavailable', 'offline'],
    ['time ran out', { msWithoutRelay: RELAY_TIMEOUT_MS }, 'unavailable', 'timeout'],
    ['not a secure address', { broken: 'insecure' }, 'unavailable', 'insecure'],
    ['setup failed', { broken: 'setup', relayOpen: true }, 'unavailable', 'setup'],
    ['blocked and alone', { relayOpen: true, blockedCount: 1 }, 'blocked', null],
    ['blocked by one, connected to another', { relayOpen: true, blockedCount: 1, otherCount: 1 }, 'connected', null],
    ['left', { ended: 'left', otherCount: 2, relayOpen: true }, 'left', null],
  ])('%s', (_, facts, status, reason) => {
    expect(deriveStatus({ ...base, ...facts })).toEqual({ status, reason });
  });

  it('counts "room full" only when nobody is connected to me', () => {
    expect(wasTurnedAway(0)).toBe(true);
    expect(wasTurnedAway(3)).toBe(false);
  });
});

it('ends the call only for what does not heal by itself', () => {
  const unavailable = (['offline', 'relays', 'timeout', 'insecure', 'setup', 'files'] as const).filter((reason) =>
    isOver({ status: 'unavailable', reason }),
  );
  expect(unavailable).toEqual(['insecure', 'setup', 'files']);
  expect(isOver({ status: 'left', reason: null })).toBe(true);
  expect(isOver({ status: 'reconnecting', reason: 'offline' })).toBe(false);
});
