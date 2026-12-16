import type { Json } from '../games';

/** Storage for this tab only, which a refresh keeps. The real one is `sessionStorage`. */
export interface TabStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

export interface Store {
  read: (key: string) => unknown;
  write: (key: string, value: Json) => void;
}

const PREFIX = 'room.table.';

/** Storage can be switched off or full. The table then works, but a refresh forgets. */
export function createStore(storage: () => TabStorage): Store {
  return {
    read: (key) => {
      try {
        return JSON.parse(storage().getItem(PREFIX + key) ?? 'null') as unknown;
      } catch {
        return null;
      }
    },
    write: (key, value) => {
      try {
        storage().setItem(PREFIX + key, JSON.stringify(value));
      } catch {
        // Nothing to do: see above.
      }
    },
  };
}
