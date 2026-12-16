const WAITS_MS = [4_000, 8_000, 16_000, 30_000, 60_000] as const;

/** How long to wait before each new try. The waits grow, so that a long problem stays quiet. */
export const retryWait = (tries: number): number => WAITS_MS[Math.min(tries, WAITS_MS.length - 1)] ?? 60_000;

export interface Retry {
  /** Call it often. It says when to try again, for as long as there is a problem. */
  due: (problem: boolean, now: number) => boolean;
}

export function createRetry(): Retry {
  let tries = 0;
  let next: number | null = null;
  return {
    due: (problem, now) => {
      if (!problem) {
        tries = 0;
        next = null;
        return false;
      }
      next ??= now + retryWait(0);
      if (now < next) return false;
      tries += 1;
      next = now + retryWait(tries);
      return true;
    },
  };
}
