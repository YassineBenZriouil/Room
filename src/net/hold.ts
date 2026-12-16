// Who is in the room, including people whose connection dropped a moment ago. Pure: the time is
// passed in. It works per person, not per tab.

/**
 * How long a person who vanished without saying goodbye stays in the list as "reconnecting". Games
 * hold a player's seat for the same time.
 */
export const HOLD_MS = 45_000;

export interface Present {
  id: string;
  /** Null while the name is not known. */
  name: string | null;
  /** None of their tabs can be reached right now. */
  quiet: boolean;
}

export interface Held {
  id: string;
  name: string | null;
  /** When the connection went quiet. Null while it works. */
  since: number | null;
}

export interface Roster {
  /** Feed it everyone the network has now; it answers with the list to show, oldest first. */
  update: (present: readonly Present[], now: number) => readonly Held[];
  /** They said goodbye, so nobody waits for them. */
  forget: (id: string) => void;
}

/** @param places How many other people fit in the room. A newcomer may take a held place. */
export function createRoster(places: number): Roster {
  // In the order they were first seen. Never shortened, so that someone who comes back late still
  // gets the same place in the list.
  const order: string[] = [];
  const held = new Map<string, Held>();

  return {
    update: (present, now) => {
      const here = new Set(present.map(({ id }) => id));
      for (const { id, name, quiet } of present) {
        if (!order.includes(id)) order.push(id);
        const before = held.get(id);
        held.set(id, { id, name: name ?? before?.name ?? null, since: quiet ? (before?.since ?? now) : null });
      }
      const waiting = [...held.values()]
        .filter(({ id }) => !here.has(id))
        .map((person) => ({ ...person, since: person.since ?? now }))
        .sort((a, b) => a.since - b.since);
      const free = Math.max(0, places - present.length);
      waiting.forEach((person, i) => {
        if (now - person.since >= HOLD_MS || waiting.length - i > free) held.delete(person.id);
        else held.set(person.id, person);
      });
      return order.flatMap((id) => held.get(id) ?? []);
    },
    forget: (id) => held.delete(id),
  };
}
