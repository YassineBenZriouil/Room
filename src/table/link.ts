import type { Json, PlayerId } from '../games';

/**
 * Everything the game table needs from the network. `src/net` implements it with Trystero, and
 * `simulated.ts` implements it in memory for tests.
 *
 * How each part maps to Trystero 0.27.0 (checked against the installed types and code):
 *
 * - `me`: `await room.getSelf()`, so create the table after it resolves. `person` is `userId`,
 *   `tab` is `peerId`.
 * - `getPeople`: the session's own list. `tabs` are the `peerId`s in `room.getPeers()` with that
 *   `userId`, and my own entry is `me.tab` plus my other tabs. `here: false` is a 'reconnecting' person, whom the
 *   session still holds a place for. Leave them out once the hold time is over or they said goodbye.
 * - `send`: one `makeAction<Json>('table')`. A `target` may be a `userId` and then reaches all tabs
 *   of that person, and no target reaches every other tab, my own too. Its channel is reliable
 *   while a connection lasts. The sender is `context.userId` and `context.peerId`, which Trystero
 *   verified, never something from the message. There is no 16 KiB limit here: large messages are
 *   split by Trystero.
 * - `getShared`, `setShared`: one `makeState<Json>('table', null, { validate })` made right after
 *   `joinRoom`, so that it takes part in the first sync. The writer is `getMeta()`'s `userId` and
 *   `peerId`, which are part of the signed record. Anyone may write, so `validate` must be
 *   `(next, { prev, userId, peerId }) => acceptsShared(next, prev, { person: userId, tab: peerId })`.
 *   The value stays with everyone left when its writer leaves, and late joiners pull it.
 * - Conflicts: the last write wins, by the writer's clock (moved forward by every record it has
 *   seen) and then by `userId`. A write can therefore lose without an error.
 * - Limits: 16 KiB of JSON by default, at most one record each 40 ms (writes in between are
 *   merged), and records stamped more than 10 seconds ahead of the receiver's clock are dropped.
 */
export interface TableLink {
  readonly me: Sender;
  /** Everyone in the room, me included. */
  getPeople: () => readonly LinkPerson[];
  /** The shared value, as the same object until it changes. Null if nobody has written one. */
  getShared: () => Shared | null;
  /** Shows at once in `getShared` here. Subscribers may be told during the call or later. */
  setShared: (value: Json) => void;
  /** To every tab of one person, or with null to every other tab in the room. Never to this tab. */
  send: (message: Json, to: PlayerId | null) => void;
  /** Called when the people or the shared value changed. */
  subscribe: (listener: () => void) => () => void;
  onMessage: (handler: (message: unknown, from: Sender) => void) => () => void;
}

/** Always from the network layer, so it can be trusted. */
export interface Sender {
  readonly person: PlayerId;
  /** One page load in one tab. A refresh gives a new one. */
  readonly tab: string;
}

export interface LinkPerson {
  readonly id: PlayerId;
  /** Already checked. Null until it has arrived. */
  readonly name: string | null;
  /** Connected tabs. For me, this tab and my other ones. */
  readonly tabs: readonly string[];
  /** False while they are reconnecting and their place is held. */
  readonly here: boolean;
}

export interface Shared {
  readonly value: unknown;
  readonly writer: Sender;
}
