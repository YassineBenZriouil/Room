import { describe, expect, it, vi } from 'vitest';
import { createRetry, retryWait } from './retry';
import { readTurnConfig } from './turn';

describe('retry', () => {
  it('waits longer each time, up to a minute', () => {
    expect([0, 1, 2, 3, 4, 5, 99].map(retryWait)).toEqual([4_000, 8_000, 16_000, 30_000, 60_000, 60_000, 60_000]);
  });

  it('tries again for as long as the problem lasts, then starts over', () => {
    const retry = createRetry();
    const tries: number[] = [];
    for (let now = 0; now <= 60_000; now += 500) if (retry.due(true, now)) tries.push(now);
    expect(tries).toEqual([4_000, 12_000, 28_000, 58_000]);
    expect(retry.due(false, 61_000)).toBe(false);
    expect(retry.due(true, 62_000)).toBe(false);
    expect(retry.due(true, 66_000)).toBe(true);
  });
});

describe('readTurnConfig', () => {
  it('is empty by default', () => {
    expect(readTurnConfig(undefined)).toEqual([]);
    expect(readTurnConfig('  ')).toEqual([]);
  });

  it('reads a list of servers, and ignores anything else with a warning', () => {
    const servers = [{ urls: ['turn:turn.example.com:3478', 'turns:turn.example.com:443'], username: 'u', credential: 'c' }];
    expect(readTurnConfig(JSON.stringify(servers))).toEqual(servers);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const bad of ['{', '{}', '[1]', '[{"urls":"https://example.com"}]', '[{"urls":[]}]', '[{"urls":"turn:a","username":1}]']) {
      expect(readTurnConfig(bad)).toEqual([]);
    }
    expect(warn).toHaveBeenCalledTimes(6);
  });
});
