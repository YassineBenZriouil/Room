// Keeps the screen of a phone on during a call, where the browser can. A phone that locks itself
// usually stops the call.
import type { RoomSession } from '../net/types';

/** Asks until it is told to stop: the system takes the lock back whenever the page is hidden. */
export function keepAwake(): () => void {
  let stopped = false;
  let asking = false;
  let lock: WakeLockSentinel | null = null;

  const ask = async () => {
    if (stopped || asking || document.visibilityState !== 'visible' || (lock && !lock.released)) return;
    asking = true;
    try {
      const got = await navigator.wakeLock.request('screen');
      if (stopped) void got.release().catch(() => {});
      else lock = got;
    } catch {
      // Not supported, or refused to save the battery. The call works without it.
    }
    asking = false;
  };
  const onEvent = () => void ask();

  document.addEventListener('visibilitychange', onEvent);
  // Some browsers refuse until the person has touched the page.
  document.addEventListener('click', onEvent);
  onEvent();

  return () => {
    if (stopped) return;
    stopped = true;
    document.removeEventListener('visibilitychange', onEvent);
    document.removeEventListener('click', onEvent);
    lock?.release().catch(() => {});
    lock = null;
  };
}

/** For as long as this stay in the room lasts. */
export function keepAwakeDuring(session: RoomSession): () => void {
  const release = keepAwake();
  const check = () => {
    const { status, reason } = session.getSnapshot();
    if (status === 'left' || status === 'full' || reason === 'setup' || reason === 'insecure') stop();
  };
  const unsubscribe = session.subscribe(check);
  const stop = () => {
    unsubscribe();
    release();
  };
  check();
  return stop;
}
