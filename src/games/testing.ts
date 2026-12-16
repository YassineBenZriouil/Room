// Shared by the tests only. Nothing in the app imports this.
import { expect } from 'vitest';
import type { Game, Json, Outcome, PlayerId, SecretInput } from './types';

/** As long as Trystero's user IDs, which are 22 characters. */
export const PEOPLE = ['Ana', 'Sam', 'Zoe', 'Max'].map((name) => name.padEnd(22, '0'));

/** Makes any change to the value throw. */
export function freeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(freeze);
  }
  return value;
}

export function mustAccept<S>(outcome: Outcome<S>): S {
  if (!outcome.ok) throw new Error(`Refused: ${outcome.reason}`);
  return freeze(outcome.state);
}

/**
 * A small stand-in for the network layer: the first person hosts, and each person has their own
 * memory and secret. `seen` holds everything that a person other than the sender could read.
 */
export class Table<S extends Json> {
  state: S;
  readonly memories = new Map<PlayerId, Json>();
  readonly seen: { to: PlayerId | 'everyone'; data: Json }[] = [];
  readonly game: Game<S>;
  readonly players: readonly PlayerId[];

  constructor(game: Game<S>, players: readonly PlayerId[], seed = 'seed') {
    this.game = game;
    this.players = players;
    this.state = freeze(game.setup(players, seed));
    this.publish(this.state);
  }

  private publish(state: S) {
    this.state = freeze(state);
    expect(this.game.isState(state)).toBe(true);
    this.seen.push({ to: 'everyone', data: state });
    for (const player of this.players) this.input(player, { type: 'state' });
  }

  input(player: PlayerId, input: SecretInput) {
    const memory = this.memories.get(player) ?? null;
    const step = freeze(this.game.secrets!.step(this.state, player, memory, `secret of ${player}`, freeze(input)));
    this.memories.set(player, step.memory);
    for (const { to, message } of step.messages) {
      this.seen.push({ to, data: message });
      this.input(to, { type: 'message', from: player, message });
    }
    for (const move of step.moves) {
      this.seen.push({ to: 'everyone', data: move });
      const outcome = this.game.applyMove(this.state, move, player);
      if (outcome.ok) this.publish(outcome.state);
    }
  }

  act(player: PlayerId, action: Json) {
    this.input(player, { type: 'act', action });
  }

  timeUp() {
    this.publish(mustAccept(this.game.applyEvent(this.state, { type: 'time-up', timer: this.game.timer(this.state)!.id })));
  }

  leave(player: PlayerId) {
    this.publish(mustAccept(this.game.applyEvent(this.state, { type: 'leave', player })));
  }
}

/** Every piece of text inside a value. */
export function textsIn(value: Json): string[] {
  if (typeof value === 'string') return [value];
  return typeof value === 'object' && value !== null ? Object.values(value).flatMap(textsIn) : [];
}
