// Coming back from the background. Phones stop a page that is not on the screen: its timers do not
// run, and its connections die without a word. Pure: the time is passed in.

/** Timers run every half second, so a longer silence means that the page was stopped. */
export const PAUSE_MS = 5_000;
/** How long "You are back in the call" stays on the screen. */
export const BACK_MS = 6_000;
/** After this long nobody is coming back any more, and the normal status says it better. */
export const REJOIN_MS = 45_000;

/** 'checking': is the call still there? 'rejoining': it was not. 'back': it is again. */
export type Away = 'checking' | 'rejoining' | 'back';

export interface PauseWatch {
  /** Call it from a timer and when the page is shown. True once, when the page is back after a stop. */
  isBack: (visible: boolean, now: number) => boolean;
}

export function createPauseWatch(): PauseWatch {
  let last: number | null = null;
  let stopped = false;
  return {
    isBack: (visible, now) => {
      if (last !== null && now - last > PAUSE_MS) stopped = true;
      last = now;
      if (!visible || !stopped) return false;
      stopped = false;
      return true;
    },
  };
}

/** What to say after a return. `reached`: people I have a working connection to. */
export function nextAway(away: Away | null, since: number, reached: number, now: number): Away | null {
  if (away === 'rejoining' && reached > 0) return 'back';
  if (away === 'rejoining' && now - since >= REJOIN_MS) return null;
  if (away === 'back' && (reached === 0 || now - since >= BACK_MS)) return null;
  return away;
}
