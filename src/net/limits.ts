// Limits on what other people can send. Someone with the link may run their own code, so nothing
// that arrives may take unbounded memory or work. Pure: the time is passed in.

/** How many people fit in a room, me included. */
export const MAX_PEOPLE = 4;

/**
 * For everything, also Trystero's own messages, which carry the shared values of a whole room.
 * Without it the limit is 256 MB for one message.
 */
export const MAX_ANY_BYTES = 262_144;
/** For one message of a game. The largest honest one, a part of a drawing, is about 9 KB. */
export const MAX_GAME_BYTES = 16_384;
/** For a microphone, group or goodbye message. The largest honest one is about 1 KB. */
export const MAX_NEWS_BYTES = 4_096;

/** One person may open the room in this many tabs. `maxUsers` counts people, not tabs. */
export const MAX_TABS = 4;

/** Lets through `burst` messages at once from each sender, and then `perSecond`. */
export function createRateLimit(perSecond: number, burst: number) {
  const senders = new Map<string, { left: number; at: number }>();
  return {
    allow: (sender: string, now: number): boolean => {
      const before = senders.get(sender);
      const left = before ? Math.min(burst, before.left + (Math.max(0, now - before.at) / 1000) * perSecond) : burst;
      senders.set(sender, { left: left < 1 ? left : left - 1, at: now });
      return left >= 1;
    },
    forget: (sender: string) => senders.delete(sender),
  };
}
