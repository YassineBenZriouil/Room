// Who this browser is in a room. Trystero makes a key pair, and the person's ID comes from it.
//
// Every room gets its own, so nobody can tell that the same person is in two rooms. It is kept in
// this browser, so that a refresh or a second tab is still the same person with the same seat.
import type { createUserIdentity, exportUserIdentity, importUserIdentity } from 'trystero';

type UserIdentity = Awaited<ReturnType<typeof createUserIdentity>>;
export interface IdentityTools {
  createUserIdentity: typeof createUserIdentity;
  exportUserIdentity: typeof exportUserIdentity;
  importUserIdentity: typeof importUserIdentity;
}

const KEY = 'room.identities';
/** The rooms used last. Someone who returns to an older one is a new person there. */
const MAX_ROOMS = 20;

interface Kept {
  /** A hash, so that this list does not hold links that still work. */
  room: string;
  key: string;
}

const isKept = (value: unknown): value is Kept =>
  typeof value === 'object' && value !== null &&
  'room' in value && typeof value.room === 'string' &&
  'key' in value && typeof value.key === 'string';

function readKept(): Kept[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter(isKept) : [];
  } catch {
    return [];
  }
}

async function hashOf(code: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`room identity ${code}`)));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Two tabs that open the same new room at once must not become two people. */
const oneAtATime = <T>(action: () => Promise<T>): Promise<T> =>
  'locks' in navigator ? (navigator.locks.request(KEY, action) as Promise<T>) : action();

export function loadIdentity(tools: IdentityTools, code: string): Promise<UserIdentity> {
  return oneAtATime(async () => {
    const room = await hashOf(code);
    const found = readKept().find((each) => each.room === room);
    // A damaged key is replaced by a new one.
    const known = found && (await tools.importUserIdentity(found.key).catch(() => null));
    const identity = known || (await tools.createUserIdentity());
    const others = readKept().filter((each) => each.room !== room);
    try {
      const all = [...others, { room, key: tools.exportUserIdentity(identity) }];
      localStorage.setItem(KEY, JSON.stringify(all.slice(-MAX_ROOMS)));
    } catch {
      // Storage is off or full. The call works, but a refresh makes a new person.
    }
    return identity;
  });
}
