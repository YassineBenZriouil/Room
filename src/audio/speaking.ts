// When a sound level counts as speaking. Pure, so it can be tested without a microphone.

/** Loudness (RMS, 0 to 1) at which speaking starts. */
export const START_LEVEL = 0.02;
/** Below this it is quiet. The gap between the two stops flicker at the edge. */
export const QUIET_LEVEL = 0.01;
/** Short pauses between words do not end speaking. */
export const HOLD_MS = 500;

export function rms(samples: Float32Array): number {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return samples.length === 0 ? 0 : Math.sqrt(sum / samples.length);
}

/** Feed it levels over time; it answers whether the person is speaking. */
export function createSpeakingDetector(): (level: number, now: number) => boolean {
  let speaking = false;
  let lastLoudAt = 0;
  return (level, now) => {
    if (level >= (speaking ? QUIET_LEVEL : START_LEVEL)) {
      speaking = true;
      lastLoudAt = now;
    } else if (now - lastLoudAt >= HOLD_MS) {
      speaking = false;
    }
    return speaking;
  };
}
