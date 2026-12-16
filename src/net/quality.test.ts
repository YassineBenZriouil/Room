import { describe, expect, it } from 'vitest';
import { micOfPerson } from './mic';
import { createQualityTracker, readStats, worst, type Sample } from './quality';

const sample = (change: Partial<Sample> = {}): Sample => ({
  rttMs: 40,
  received: 0,
  lost: 0,
  jitterMs: 5,
  sendLoss: 0,
  ...change,
});

describe('connection quality', () => {
  it.each([
    [{}, 'good'],
    [{ rttMs: 300 }, 'fair'],
    [{ rttMs: 900 }, 'weak'],
    [{ rttMs: Infinity }, 'weak'],
    [{ jitterMs: 50 }, 'fair'],
    [{ sendLoss: 0.2 }, 'weak'],
    [{ rttMs: null }, null],
  ])('%o is %s', (change, quality) => {
    expect(createQualityTracker()(sample(change))).toBe(quality);
  });

  it('counts loss between readings, not since the start', () => {
    const track = createQualityTracker();
    track(sample({ received: 10_000, lost: 900 }));
    expect(track(sample({ received: 10_150, lost: 900 }))).toBe('good');
    expect(track(sample({ received: 10_280, lost: 920 }))).toBe('fair');
    expect(track(sample({ received: 10_360, lost: 990 }))).toBe('weak');
  });

  it('ignores one slow answer, but not three', () => {
    const track = createQualityTracker();
    track(sample());
    expect(track(sample({ rttMs: 2_000 }))).toBe('good');
    expect(track(sample({ rttMs: Infinity }))).toBe('good');
    expect(track(sample({ rttMs: Infinity }))).toBe('weak');
  });

  it('starts again when the totals go back', () => {
    const track = createQualityTracker();
    track(sample({ received: 5_000, lost: 100 }));
    expect(track(sample({ received: 10, lost: 0 }))).toBe('good');
  });

  it('reads the browser report, and takes the worst tab', () => {
    const report = new Map<string, Record<string, unknown>>([
      ['a', { type: 'inbound-rtp', kind: 'audio', packetsReceived: 100, packetsLost: 2, jitter: 0.004 }],
      ['b', { type: 'remote-inbound-rtp', kind: 'audio', fractionLost: 0.01 }],
      ['c', { type: 'candidate-pair', nominated: true, state: 'succeeded', currentRoundTripTime: 0.02 }],
      ['d', { type: 'codec' }],
    ]);
    expect(readStats(report)).toEqual({ rttMs: 20, received: 100, lost: 2, jitterMs: 4, sendLoss: 0.01 });
    expect(worst(['good', 'weak', 'fair'])).toBe('weak');
    expect(worst([])).toBeNull();
  });
});

describe('the microphone of a person with several tabs', () => {
  it.each([
    [['muted'], 'muted'],
    [['off'], 'off'],
    [['muted', 'on'], 'on'],
    [['on', 'muted'], 'on'],
    [['on', null], 'on'],
    [['muted', null], null],
    [['off', 'muted'], 'muted'],
    [[], null],
  ] as const)('%o shows %s', (tabs, shown) => {
    expect(micOfPerson(tabs)).toBe(shown);
  });
});
