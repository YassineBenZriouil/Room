// Corrects this browser's clock when it is wrong.
//
// Trystero stamps what it sends with `Date.now()`. Someone whose clock is more than 10 seconds
// behind drops the names and games of the others, and with more than a minute of difference people
// may not find each other either (measured in phase 9: 62 seconds instead of under 1). The server
// that Room itself comes from says what time it is in every answer, so no other service is asked.

/** The header has whole seconds, and Trystero copes with 10. Smaller errors are left alone. */
const TOLERATED_MS = 2_000;
const WAIT_MS = 2_000;

/** The browser's own clock, before any correction. */
const deviceNow = Date.now.bind(Date);
let correction = 0;

/** How far this clock is behind, in milliseconds, or null if the server did not say. */
export async function readClockError(ask: typeof fetch = fetch, now: () => number = deviceNow): Promise<number | null> {
  try {
    const before = now();
    const answer = await ask('/', { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(WAIT_MS) });
    const after = now();
    const told = Date.parse(answer.headers.get('date') ?? '');
    // On average half of the second has passed already.
    return Number.isNaN(told) ? null : told + 500 - (before + after) / 2;
  } catch {
    return null;
  }
}

/** Call it before joining a room. Without an answer, everything stays as it was. */
export async function correctClock(ask?: typeof fetch): Promise<void> {
  const error = await readClockError(ask);
  if (error === null) return;
  correction = Math.abs(error) > TOLERATED_MS ? error : 0;
  // Trystero has no setting for this, so the whole page gets the right time. Timers and everything
  // that only compares two times are not affected.
  Date.now = correction === 0 ? deviceNow : () => Math.round(deviceNow() + correction);
}
