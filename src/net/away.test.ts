import { describe, expect, it } from 'vitest';
import { BACK_MS, createPauseWatch, nextAway, PAUSE_MS, REJOIN_MS } from './away';

describe('noticing that the page was stopped', () => {
  it('reports it once, and only for a real stop', () => {
    const watch = createPauseWatch();
    expect(watch.isBack(true, 1_000)).toBe(false);
    expect(watch.isBack(true, 1_500)).toBe(false);
    expect(watch.isBack(true, 1_500 + PAUSE_MS)).toBe(false);
    expect(watch.isBack(true, 60_000)).toBe(true);
    expect(watch.isBack(true, 60_500)).toBe(false);
  });

  it('waits until the page is on the screen, also if its timers ran before that', () => {
    const watch = createPauseWatch();
    watch.isBack(true, 0);
    expect(watch.isBack(false, 60_000)).toBe(false);
    expect(watch.isBack(false, 60_500)).toBe(false);
    expect(watch.isBack(true, 61_000)).toBe(true);
  });

  it('says nothing about a page that was hidden but kept running', () => {
    const watch = createPauseWatch();
    for (let now = 0; now < 30_000; now += 1_000) expect(watch.isBack(false, now)).toBe(false);
    expect(watch.isBack(true, 30_000)).toBe(false);
  });
});

describe('what to say after a return', () => {
  it('goes from rejoining to back, then to nothing', () => {
    expect(nextAway('checking', 0, 1, 1_000)).toBe('checking');
    expect(nextAway('rejoining', 0, 0, 1_000)).toBe('rejoining');
    expect(nextAway('rejoining', 0, 1, 1_000)).toBe('back');
    expect(nextAway('back', 0, 1, BACK_MS - 1)).toBe('back');
    expect(nextAway('back', 0, 1, BACK_MS)).toBeNull();
  });

  it('stops promising when nobody comes back, or the call drops again', () => {
    expect(nextAway('rejoining', 0, 0, REJOIN_MS)).toBeNull();
    expect(nextAway('back', 0, 0, 1_000)).toBeNull();
    expect(nextAway(null, 0, 2, 1_000)).toBeNull();
  });
});
