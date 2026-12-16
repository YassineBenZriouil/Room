// An in-memory network for tests. Nothing in the app imports this.
import type { Json, PlayerId } from '../games';
import { createRandom } from '../games/random';
import { acceptsShared, MAX_SHARED_BYTES } from './envelope';
import type { LinkPerson, Sender, Shared, TableLink } from './link';

export interface Conditions {
  /** Every message takes a random time between these, so messages overtake each other. */
  minDelayMs: number;
  maxDelayMs: number;
  /** Chances from 0 to 1. The first sync with a new connection is never dropped. */
  drop: number;
  duplicate: number;
}

/** As in Trystero: the wall clock and a counter, then the writer. */
type Stamped = Shared & { readonly wall: number; readonly count: number };

const CONNECT_MS = 200;
const RESYNC_MS = 15_000;
const MAX_FUTURE_MS = 10_000;

const isNewer = (a: Stamped, b: Stamped | null) =>
  !b ||
  (a.wall - b.wall ||
    a.count - b.count ||
    (a.writer.person === b.writer.person ? 0 : a.writer.person < b.writer.person ? -1 : 1) ||
    (a.writer.tab === b.writer.tab ? 0 : a.writer.tab < b.writer.tab ? -1 : 1)) > 0;

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export interface Delivery {
  readonly from: Sender;
  readonly to: Sender;
  readonly kind: 'message' | 'shared';
  readonly data: Json;
}

/** One open page. */
export class SimulatedTab implements TableLink {
  readonly me: Sender;
  /** How far this computer's clock is from the right time. */
  readonly clockOffset: number;
  readonly network: SimulatedNetwork;
  open = true;
  record: Stamped | null = null;
  readonly held = new Map<PlayerId, ReturnType<typeof setTimeout>>();
  private readonly listeners = new Set<() => void>();
  private readonly handlers = new Set<(message: unknown, from: Sender) => void>();
  private last = { wall: 0, count: 0 };

  constructor(network: SimulatedNetwork, me: Sender, clockOffset: number) {
    this.network = network;
    this.me = me;
    this.clockOffset = clockOffset;
  }

  now = () => Date.now() + this.clockOffset;

  getPeople = (): readonly LinkPerson[] => {
    const tabs = [this, ...this.network.connectedTo(this)];
    const ids = [...new Set([...tabs.map(({ me }) => me.person), ...this.held.keys()])];
    return ids.map((id) => {
      const mine = tabs.filter(({ me }) => me.person === id).map(({ me }) => me.tab);
      return { id, name: id.replace(/0+$/, ''), tabs: mine, here: mine.length > 0 };
    });
  };

  getShared = () => this.record;

  setShared = (value: Json) => {
    if (!this.open) return;
    if (JSON.stringify(value).length > MAX_SHARED_BYTES) throw new Error('The shared value is too large.');
    const wall = Math.max(this.now(), this.last.wall);
    const count = wall === this.last.wall ? this.last.count + 1 : 0;
    const record: Stamped = { value: copy(value), writer: this.me, wall, count };
    if (!this.network.isModified(this) && !acceptsShared(record.value, this.record?.value ?? null, this.me)) return;
    this.last = { wall, count };
    this.record = record;
    this.tell();
    for (const tab of this.network.connectedTo(this)) this.network.deliver(this, tab, 'shared', record);
  };

  send = (message: Json, to: PlayerId | null) => {
    if (!this.open) return;
    for (const tab of this.network.connectedTo(this)) {
      if (to === null || tab.me.person === to) this.network.deliver(this, tab, 'message', message);
    }
  };

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  onMessage = (handler: (message: unknown, from: Sender) => void) => {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  };

  tell = () => {
    for (const listener of [...this.listeners]) listener();
  };

  take(record: Stamped) {
    if (record.wall > this.now() + MAX_FUTURE_MS || !isNewer(record, this.record)) return;
    if (record.wall > this.last.wall || (record.wall === this.last.wall && record.count > this.last.count)) {
      this.last = { wall: record.wall, count: record.count };
    }
    if (!acceptsShared(record.value, this.record?.value ?? null, record.writer)) return;
    this.record = { ...record, value: copy(record.value) };
    this.tell();
  }

  hear(message: Json, from: Sender) {
    for (const handler of [...this.handlers]) handler(copy(message), from);
  }
}

export class SimulatedNetwork {
  conditions: Conditions = { minDelayMs: 20, maxDelayMs: 20, drop: 0, duplicate: 0 };
  holdMs = 15_000;
  /** Everything that reached a tab, in order. */
  readonly log: Delivery[] = [];
  /** Throws past this many deliveries, which is how tests notice endless loops. */
  budget = 20_000;
  private readonly tabs: SimulatedTab[] = [];
  private readonly links = new Set<string>();
  private readonly modified = new Set<SimulatedTab>();
  private readonly chance: () => number;
  private readonly resync: ReturnType<typeof setInterval>;
  private nextTab = 0;

  constructor(seed = 'network') {
    const random = createRandom(seed);
    this.chance = () => random.below(1_000_000) / 1_000_000;
    this.resync = setInterval(() => this.eachLink((a, b) => this.sync(a, b, false)), RESYNC_MS);
  }

  private key = (a: SimulatedTab, b: SimulatedTab) => [a.me.tab, b.me.tab].sort().join(' ');

  private eachLink(action: (a: SimulatedTab, b: SimulatedTab) => void) {
    for (const a of this.tabs) for (const b of this.tabs) if (a.me.tab < b.me.tab && this.links.has(this.key(a, b))) action(a, b);
  }

  connectedTo(tab: SimulatedTab): SimulatedTab[] {
    return this.tabs.filter((other) => other !== tab && this.links.has(this.key(tab, other)));
  }

  isModified = (tab: SimulatedTab) => this.modified.has(tab);
  /** Lets a tab write any shared value. The others still check it. */
  modify = (tab: SimulatedTab) => this.modified.add(tab);

  join(person: PlayerId, clockOffset = 0): SimulatedTab {
    // Not in order of joining, as real ones would not be either.
    const tab = new SimulatedTab(this, { person, tab: `${(this.nextTab++ * 7) % 10}-tab-${this.nextTab}` }, clockOffset);
    this.tabs.push(tab);
    for (const other of this.tabs) if (other !== tab) setTimeout(() => this.connect(tab, other), CONNECT_MS);
    return tab;
  }

  connect(a: SimulatedTab, b: SimulatedTab) {
    if (!a.open || !b.open || this.links.has(this.key(a, b))) return;
    this.links.add(this.key(a, b));
    for (const [from, to] of [[a, b], [b, a]] as const) {
      clearTimeout(to.held.get(from.me.person));
      to.held.delete(from.me.person);
    }
    a.tell();
    b.tell();
    this.sync(a, b, true);
  }

  private sync(a: SimulatedTab, b: SimulatedTab, sure: boolean) {
    if (a.record) this.deliver(a, b, 'shared', a.record, sure);
    if (b.record) this.deliver(b, a, 'shared', b.record, sure);
  }

  /** Breaks one connection. Each side holds the other's place. */
  cut(a: SimulatedTab, b: SimulatedTab, goodbye = false) {
    if (!this.links.delete(this.key(a, b))) return;
    for (const [from, to] of [[a, b], [b, a]] as const) {
      const { person } = from.me;
      const isGone = person !== to.me.person && !this.connectedTo(to).some(({ me }) => me.person === person);
      if (isGone && !goodbye) {
        to.held.set(person, setTimeout(() => {
          to.held.delete(person);
          to.tell();
        }, this.holdMs));
      }
      if (to.open) to.tell();
    }
  }

  /** The page closes. Without a goodbye it looks like a lost connection. */
  close(tab: SimulatedTab, goodbye = false) {
    tab.open = false;
    for (const other of this.connectedTo(tab)) this.cut(tab, other, goodbye);
    this.tabs.splice(this.tabs.indexOf(tab), 1);
    for (const timer of tab.held.values()) clearTimeout(timer);
  }

  /** The network of one computer fails, or comes back. */
  offline(tab: SimulatedTab) {
    for (const other of this.connectedTo(tab)) this.cut(tab, other);
  }
  online(tab: SimulatedTab) {
    for (const other of this.tabs) if (other !== tab) this.connect(tab, other);
  }

  deliver(from: SimulatedTab, to: SimulatedTab, kind: 'message', data: Json): void;
  deliver(from: SimulatedTab, to: SimulatedTab, kind: 'shared', data: Stamped, sure?: boolean): void;
  deliver(from: SimulatedTab, to: SimulatedTab, kind: Delivery['kind'], data: Json | Stamped, sure = false) {
    const { minDelayMs, maxDelayMs, drop, duplicate } = this.conditions;
    const times = !sure && this.chance() < drop ? 0 : this.chance() < duplicate ? 2 : 1;
    const sent = copy(data);
    for (let i = 0; i < times; i++) {
      setTimeout(() => {
        if (!this.links.has(this.key(from, to))) return;
        if (this.log.length >= this.budget) throw new Error('Too many messages. Is something going round in circles?');
        if (kind === 'shared') {
          this.log.push({ from: from.me, to: to.me, kind, data: (sent as Stamped).value as Json });
          to.take(sent as Stamped);
        } else {
          this.log.push({ from: from.me, to: to.me, kind, data: sent as Json });
          to.hear(sent as Json, from.me);
        }
      }, minDelayMs + this.chance() * (maxDelayMs - minDelayMs));
    }
  }

  stop() {
    clearInterval(this.resync);
  }
}
