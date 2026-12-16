import type { joinRoom, JsonValue } from 'trystero';
import { createRateLimit, MAX_GAME_BYTES } from './limits';
import { acceptsShared, type LinkPerson, type Sender, type Shared, type TableLink } from '../table';

type Room = ReturnType<typeof joinRoom>;

export interface TableChannel {
  /** The link for this tab, once its own identity is known. */
  link: (me: Sender, getPeople: () => readonly LinkPerson[]) => TableLink;
  /** Tells the game table if the people changed. Cheap, so it can be called often. */
  peopleChanged: () => void;
  close: () => void;
}

/**
 * The game table's side of a Trystero room. `src/table/link.ts` explains the mapping. Call it
 * right after joinRoom, so that the shared value takes part in the first sync.
 */
export function openTableChannel(room: Room): TableChannel {
  const listeners = new Set<() => void>();
  const cleanups: (() => void)[] = [];
  let readPeople: () => readonly LinkPerson[] = () => [];
  let people: readonly LinkPerson[] = [];
  let shared: Shared | null = null;
  let closed = false;

  const state = room.makeState<JsonValue>('table', null, {
    validate: (next, { prev, userId, peerId }) => acceptsShared(next, prev, { person: userId, tab: peerId }),
  });
  const action = room.makeAction<JsonValue>('table');
  // A fast pen sends about 30 messages a second, and a whole drawing is up to 65 at once. Whatever
  // is dropped here, the table asks for or sends again.
  const rate = createRateLimit(60, 200);

  const tell = () => {
    for (const listener of [...listeners]) listener();
  };
  const peopleChanged = () => {
    if (closed) return;
    const next = readPeople();
    if (JSON.stringify(next) === JSON.stringify(people)) return;
    people = next;
    tell();
  };
  cleanups.push(
    state.onChange(tell),
    action.onReceive(({ peerId, byteLength }) => byteLength <= MAX_GAME_BYTES && rate.allow(peerId, Date.now())),
    room.onPeerLeave(({ peerId }) => rate.forget(peerId)),
  );

  return {
    peopleChanged,
    close: () => {
      closed = true;
      listeners.clear();
      for (const cleanup of cleanups.splice(0)) cleanup();
    },
    link: (me, getPeople) => {
      readPeople = getPeople;
      people = getPeople();
      return {
        me,
        getPeople: () => people,
        getShared: () => {
          const meta = state.getMeta();
          const value = state.get();
          if (!meta || value === null) return null;
          // The same object until it changes.
          if (shared?.value !== value || shared.writer.tab !== meta.peerId) {
            shared = { value, writer: { person: meta.userId, tab: meta.peerId } };
          }
          return shared;
        },
        setShared: (value) => {
          // A write that lost against a newer one needs no answer: the newer one is on its way.
          if (!closed) state.set(value as JsonValue).catch(() => {});
        },
        send: (message, to) => {
          // The table sends again whatever matters and was not confirmed.
          if (!closed) action.send(message as JsonValue, to === null ? {} : { target: to }).catch(() => {});
        },
        subscribe: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        onMessage: (handler) => {
          const stop = action.onMessage((message, { userId, peerId }) => handler(message, { person: userId, tab: peerId }));
          cleanups.push(stop);
          return stop;
        },
      };
    },
  };
}
