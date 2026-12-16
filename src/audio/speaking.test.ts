import { describe, expect, it } from 'vitest';
import { createSpeakingDetector, HOLD_MS, QUIET_LEVEL, rms, START_LEVEL } from './speaking';

describe('speaking', () => {
  it('measures loudness', () => {
    expect(rms(new Float32Array())).toBe(0);
    expect(rms(new Float32Array([0.5, -0.5]))).toBeCloseTo(0.5);
  });

  it('starts only above the threshold', () => {
    const detect = createSpeakingDetector();
    expect(detect(START_LEVEL - 0.001, 0)).toBe(false);
    expect(detect(START_LEVEL, 100)).toBe(true);
  });

  it('holds through a short pause, then ends', () => {
    const detect = createSpeakingDetector();
    detect(0.2, 1000);
    expect(detect(0, 1000 + HOLD_MS - 1)).toBe(true);
    expect(detect(0.2, 1600)).toBe(true);
    expect(detect(0, 1600 + HOLD_MS - 1)).toBe(true);
    expect(detect(0, 1600 + HOLD_MS)).toBe(false);
  });

  it('does not flicker between the two levels', () => {
    const detect = createSpeakingDetector();
    const middle = (START_LEVEL + QUIET_LEVEL) / 2;
    expect(detect(middle, 0)).toBe(false);
    detect(START_LEVEL, 100);
    for (let now = 200; now < 3000; now += 100) expect(detect(middle, now)).toBe(true);
  });
});
