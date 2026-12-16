import type { BoardProps } from '../boards/types';
import { fitsPlayers, GAMES, loadGame, type Game, type GameId, type Json, type PlayerId } from '../games';
import { isFields, isWhole } from '../games/check';
import { isDrawer, type DrawState } from '../games/draw/state';
import type { Drawing, StrokeMessage } from '../games/draw/strokes';
import { seatOf } from '../games/seats';
import type { SecretInput } from '../games/types';
import { keepNewest } from '../room/remember';
import { createDrawing, isDrawingMessage } from './drawing';
import { isSound, readShared, seatedIn, seatsOf, type Envelope, type Playing, type Receipt, type Table } from './envelope';
import type { LinkPerson, Sender, Shared, TableLink } from './link';
import { createOutbox, type Ack } from './outbox';
import { createStore, type TabStorage } from './store';
import { createTabs, type ClaimMessage } from './tabs';

export type TableStage = 'idle' | 'loading' | 'seating' | 'playing' | 'over';

export interface TableSeat {
  readonly player: PlayerId;
  readonly name: string;
  /** 'held': reconnecting, and the seat is kept for them. */
  readonly presence: 'here' | 'held' | 'gone';
  /** They have left this game for good. */
  readonly left: boolean;
}

/** The props of a board. The draw board also gets `drawing` and `onStroke`. */
export interface TableBoard extends BoardProps<Json, Json> {
  readonly drawing: Drawing | null;
  readonly onStroke: (message: StrokeMessage) => void;
}

export interface TableSnapshot {
  readonly stage: TableStage;
  readonly game: GameId | null;
  /** Different for every lobby and every game. */
  readonly id: string | null;
  readonly host: PlayerId | null;
  readonly seats: readonly TableSeat[];
  /** I have a seat, in this tab or in another one. */
  readonly seated: boolean;
  /** I have a seat, but another tab of mine plays. `playHere` moves it to this one. */
  readonly elsewhere: boolean;
  /** The rules could not be downloaded. Only a new page load can try again: see `LoadProblem`. */
  readonly failed: boolean;
  /** What I can do now. The host still checks it. */
  readonly can: Readonly<Record<'choose' | 'sit' | 'stand' | 'start' | 'again' | 'stop', boolean>>;
  /** Set in 'playing' and 'over'. */
  readonly board: TableBoard | null;
}

export interface TableEngine {
  subscribe: (listener: () => void) => () => void;
  /** The same object until something changes. */
  getSnapshot: () => TableSnapshot;
  /** Opens a table for a game, and takes the first seat. Only when nothing is being played. */
  choose: (game: GameId) => void;
  sit: () => void;
  /** Gives up the seat. During a game this is final, but the person can go on watching. */
  stand: () => void;
  start: () => void;
  /** A new game with the same people, or a lobby if too few of them are still here. */
  again: () => void;
  /** Ends the game for everyone and clears the table. */
  stop: () => void;
  playHere: () => void;
  /** Saves the drawing now. Call it on `pagehide`. */
  flush: () => void;
  dispose: () => void;
}

export interface TableOptions {
  link: TableLink;
  /** `sessionStorage` unless a test gives something else. */
  storage?: TabStorage;
  now?: () => number;
  /** At least 128 random bits as text. */
  random?: () => string;
  load?: (id: GameId) => Promise<Game>;
  /**
   * How long to wait for a player whom this page has never seen. For everyone else the link
   * decides. Pass the hold time of the link, `HOLD_MS` in `src/net`.
   */
  holdMs?: number;
}

/** Long enough for the host to refresh the page. */
export const HANDOVER_MS = 3_000;
/**
 * After being alone or just loaded, others may know something newer. Nothing is written to the
 * shared value until it had time to arrive.
 */
export const SETTLE_MS = 2_000;
const ASK_TIME_MS = 2_000;
const MAX_TIME_ASKS = 5;
const MAX_BODY_CHARS = 4_000;
const MAX_DEFENCES = 3;
const MAX_ROUNDS = 100;
/** People, tabs and names that are remembered. A room holds 4 people, but they can come and go. */
const MAX_REMEMBERED = 200;

/** The name of a person this tab has not met yet. */
export const NO_NAME = 'Someone';

type Ask = { readonly what: 'sit' | 'stand' | 'start' | 'again' | 'stop' } | { readonly what: 'move'; readonly base: number; readonly move: Json };

const randomText = (): string =>
  [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, '0')).join('');

const same = (a: object, b: object): boolean => {
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  return Object.keys(left).every((key) => Object.is(left[key], right[key]));
};

/** By content, so that a link which wraps an unchanged value again does no harm. */
const isSameShared = (a: Shared | null, b: Shared | null): boolean =>
  a === b || (a !== null && b !== null && a.writer.tab === b.writer.tab && JSON.stringify(a.value) === JSON.stringify(b.value));

/**
 * The game table of one browser tab. The shared value is the only truth: whoever it names as host
 * applies every change, and everyone else asks that host.
 *
 * Nothing is written to the shared value while nobody else is connected, because the last write
 * wins and a person with a broken connection would overwrite the game that goes on without them.
 * Such changes stay in a local `draft`. It is published once others are back, unless the shared
 * value changed in the meantime.
 */
export function createTable(options: TableOptions): TableEngine {
  const { link } = options;
  const me = link.me;
  const now = options.now ?? (() => Date.now());
  const random = options.random ?? randomText;
  const load = options.load ?? loadGame;
  const holdMs = options.holdMs ?? 45_000;
  const store = createStore(() => options.storage ?? sessionStorage);

  const listeners = new Set<() => void>();
  let disposed = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let wakeAt = Infinity;
  const wake = (at: number) => {
    wakeAt = Math.min(wakeAt, at);
  };

  const send = (message: object, to: PlayerId | null) => link.send(message as Json, to);
  const tabs = createTabs(me.tab, store, now, wake, (message: ClaimMessage) => send(message, me.person));
  const outbox = createOutbox(now, wake, send);
  const drawings = createDrawing(me, store, now, wake, link.send);

  // People.
  let people: readonly LinkPerson[] = [];
  const seen = new Set<PlayerId>();
  const missingSince = new Map<string, number>();
  let names: Record<PlayerId, string> = {};
  let nameOf = (player: PlayerId): string => names[player] ?? NO_NAME;
  let alone = true;
  let settledAt = Infinity;

  // The table.
  let shared: Shared | null = null;
  /** My own changes that are not published yet. */
  let draft: Envelope | null = null;
  let envelope: Envelope | null = null;
  const games = new Map<GameId, Game | 'loading' | 'failed'>();
  /** The last game that this tab hosted, for as long as it has not lost touch with anyone. */
  let hosted: { table: Playing; defences: number } | null = null;

  // Secrets. `memory` and `secret` belong to the game `secretsOf`.
  let secretsOf: string | null = null;
  let secret = '';
  let memory: Json = null;
  let inputs: { table: string; input: SecretInput }[] = [];
  let steppedAt: Envelope | null = null;

  let clock: { table: string; timer: string; endsAt: number; asks: number; askAt: number | null } | null = null;
  const handled = new Map<string, number>();
  let resultFor: { state: Json; result: ReturnType<Game['result']> } | null = null;

  const personOf = (id: PlayerId) => people.find((person) => person.id === id);
  const isHere = (id: PlayerId) => id === me.person || personOf(id)?.here === true;
  const presenceOf = (id: PlayerId): TableSeat['presence'] => {
    if (isHere(id)) return 'here';
    if (personOf(id)) return 'held';
    if (seen.has(id)) return 'gone';
    // This page has only just loaded, or it never reached them. The link knows nothing about them.
    const until = missing(`never ${id}`) + holdMs;
    if (until <= now()) return 'gone';
    wake(until);
    return 'held';
  };
  /** Since when something has been missing, starting now if this is the first time. */
  const missing = (what: string): number => {
    const since = missingSince.get(what) ?? now();
    missingSince.set(what, since);
    keepNewest(missingSince, MAX_REMEMBERED);
    return since;
  };

  const ready = (id: GameId): Game | null => {
    const game = games.get(id);
    if (typeof game === 'object') return game;
    if (game === undefined) {
      games.set(id, 'loading');
      load(id).then(
        (loaded) => {
          games.set(id, loaded);
          run();
        },
        () => {
          games.set(id, 'failed');
          run();
        },
      );
    }
    return null;
  };

  /** The table and its rules, or null while the rules are missing or the state is damaged. */
  const playing = (): { table: Playing; game: Game; over: boolean } | null => {
    const table = envelope?.table;
    if (table?.stage !== 'playing') return null;
    const game = ready(table.game);
    if (!game || !isSound(table, game)) return null;
    return { table, game, over: readResult(game, table.state) !== null };
  };
  const readResult = (game: Game, state: Json) => {
    if (resultFor?.state !== state) resultFor = { state, result: game.result(state) };
    return resultFor.result;
  };
  const isDamaged = () => {
    const table = envelope?.table;
    const game = table && games.get(table.game);
    return table?.stage === 'playing' && typeof game === 'object' && game !== null && !isSound(table, game);
  };

  const amHost = () => envelope?.host === me.person && envelope.tab === me.tab;
  const isSettling = () => !alone && now() < settledAt;

  // Changing the table.

  const commit = (table: Table | null) => {
    const next: Envelope = { v: 1, move: (envelope?.move ?? 0) + 1, host: me.person, tab: me.tab, table };
    envelope = next;
    if (alone || isSettling()) {
      draft = next;
    } else {
      draft = null;
      if (hosted?.table.id !== table?.id) hosted = null;
      if (table?.stage === 'playing') hosted = { table, defences: hosted?.defences ?? 0 };
      link.setShared(next as unknown as Json);
      shared = link.getShared();
    }
    run();
  };

  const timeLeft = (table: Playing, game: Game, state: Json): Playing['timer'] => {
    const timer = game.timer(state);
    if (!timer) return null;
    const keeps = clock?.table === table.id && clock.timer === timer.id;
    return { id: timer.id, left: keeps ? Math.max(0, clock!.endsAt - now()) : timer.ms };
  };

  const play = (table: Playing, game: Game, state: Json, done: Playing['done'] = table.done) =>
    commit({ ...table, state, done, timer: timeLeft(table, game, state) });

  const begin = (id: GameId, players: readonly PlayerId[]) => {
    const game = ready(id);
    if (!game) return;
    const state = game.setup(players, random());
    const timer = game.timer(state);
    commit({
      stage: 'playing',
      id: random(),
      game: id,
      state,
      timer: timer && { id: timer.id, left: timer.ms },
      done: players.map(() => null),
    });
  };

  const seat = (id: GameId, seats: readonly PlayerId[]) => commit({ stage: 'seating', id: random(), game: id, seats });

  /** Only on the host, with `from` as the network layer reported it. */
  const answer = (ask: unknown, from: PlayerId, receipt: Receipt) => {
    const table = envelope?.table;
    if (!table || !isFields(ask)) return;
    const { what } = ask;
    const info = GAMES.find(({ id }) => id === table.game)!;
    const has = seatedIn(table).includes(from);

    if (table.stage === 'seating') {
      if (what === 'sit' && !has && table.seats.length < info.maxPlayers) {
        commit({ ...table, seats: [...table.seats, from] });
      } else if (what === 'stand' && has) {
        const seats = table.seats.filter((each) => each !== from);
        commit(seats.length > 0 ? { ...table, seats } : null);
      } else if (what === 'start' && has && fitsPlayers(info, table.seats.length) && table.seats.every(isHere)) {
        begin(table.game, table.seats);
      } else if (what === 'stop' && has) {
        commit(null);
      }
      return;
    }

    const current = playing();
    if (!current) return;
    const { game, over } = current;
    const { players, left } = seatsOf(table);
    if (what === 'stop' && players.includes(from)) return commit(null);
    if (what === 'again' && over && has) {
      const still = players.filter((player, i) => !left[i] && isHere(player));
      if (fitsPlayers(info, still.length)) begin(table.game, still);
      else seat(table.game, still);
      return;
    }
    if (over || !has) return;
    if (what === 'stand') {
      // The event is made here. All that the person sent was the wish to stand up.
      const outcome = game.applyEvent(table.state, { type: 'leave', player: from });
      if (outcome.ok) play(table, game, outcome.state);
      return;
    }
    if (what !== 'move') return;
    const index = players.indexOf(from);
    const last = table.done[index];
    if (last?.tab === receipt.tab && receipt.n <= last.n) return;
    // A late move could be legal again, but it was meant for another position. Moves of games with
    // secrets name their own turn, and several people can make them at once.
    if (!game.secrets && ask.base !== envelope!.move) return;
    const outcome = game.applyMove(table.state, ask.move, from);
    if (outcome.ok) play(table, game, outcome.state, table.done.with(index, receipt));
  };

  const ask = (body: Ask) => {
    const table = envelope?.table;
    if (!table) return;
    if (amHost()) answer(body, me.person, { tab: me.tab, n: outbox.nextNumber() });
    else outbox.add(table.id, body);
    run();
  };

  // Secrets.

  const openSecrets = (table: string) => {
    if (secretsOf === table) return;
    secretsOf = table;
    const saved = store.read('secrets');
    if (isFields(saved) && saved.table === table && typeof saved.secret === 'string') {
      secret = saved.secret;
      memory = (saved.memory ?? null) as Json;
    } else {
      secret = random();
      memory = null;
      saveSecrets();
    }
  };
  const saveSecrets = () => store.write('secrets', { table: secretsOf, secret, memory });

  /** Runs one step at a time: a step can change the state, which only adds another input. */
  const runSecrets = () => {
    const current = playing();
    const { secrets } = current?.game ?? {};
    if (!current || !secrets || !tabs.isActive() || seatOf(seatsOf(current.table), me.person) < 0) {
      inputs = [];
      steppedAt = null;
      return;
    }
    const { table } = current;
    openSecrets(table.id);
    if (steppedAt !== envelope) {
      steppedAt = envelope;
      // Private messages wait until the state has been seen, for example after a refresh.
      inputs.unshift({ table: table.id, input: { type: 'state' } });
    }
    const next = inputs.shift();
    if (!next) return;
    again = true;
    if (next.table !== table.id) return;
    const step = secrets.step(table.state, me.person, memory, secret, next.input);
    // Saved first. After a refresh the moves could not be explained without it.
    if (JSON.stringify(step.memory) !== JSON.stringify(memory)) {
      memory = step.memory;
      saveSecrets();
    }
    for (const { to, message } of step.messages) outbox.add(table.id, message, to);
    for (const move of step.moves) {
      const body: Ask = { what: 'move', base: envelope!.move, move };
      // Steps send again until the state catches up. One copy on its way is enough.
      const isWaiting = outbox.waiting().some((mail) => JSON.stringify((mail.body as { move?: Json }).move) === JSON.stringify(move));
      if (next.input.type !== 'state' || !isWaiting) ask(body);
    }
  };

  // What the host does by itself, and who becomes the host.

  const isReachable = (host: Envelope) =>
    host.host === me.person ? host.tab === me.tab : isHere(host.host) && personOf(host.host)!.tabs.includes(host.tab);

  const takeOver = (table: Table, over: boolean) => {
    const { host, tab } = envelope!;
    if (host === me.person) {
      // I refreshed, or I moved the game to this tab.
      if (tabs.isActive()) commit(table);
      return;
    }
    const seated = seatedIn(table);
    const hasSeat = over || seated.includes(host);
    const key = `host ${host} ${tab}`;
    if (isReachable(envelope!)) {
      missingSince.delete(key);
      if (hasSeat) return;
    } else if (presenceOf(host) !== 'gone' && hasSeat) {
      const until = missing(key) + HANDOVER_MS;
      // Alone, it is more likely that my own connection is the broken one.
      if (alone) return;
      if (until > now()) return wake(until);
    }
    const order = table.stage === 'seating' ? table.seats : seatsOf(table).players;
    const at = order.indexOf(host);
    const next = [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0))].find(
      (player) => seated.includes(player) && isHere(player),
    );
    if (next === me.person && tabs.isActive()) return commit(table);
    if (next !== undefined || over || [...seated, host].some((player) => presenceOf(player) !== 'gone')) return;
    // Nobody who could go on is left. Any browser may clear the table, so the choice is only to
    // keep them from all doing it at once.
    const first = people.filter(({ here }) => here).map(({ id }) => id).sort()[0];
    if (first === me.person && tabs.isActive()) commit(null);
  };

  const hostDuties = () => {
    const table = envelope?.table;
    if (!table || isSettling() || isDamaged()) return;
    const current = playing();
    if (table.stage === 'playing' && !current) return;
    if (!amHost()) return takeOver(table, current?.over ?? false);
    if (!tabs.isActive()) return;

    for (const { body, n } of outbox.takeHostMail()) {
      if (envelope?.table?.id === table.id) answer(body, me.person, { tab: me.tab, n });
    }
    if (envelope?.table !== table) return;

    if (table.stage === 'seating') {
      const seats = table.seats.filter((player) => presenceOf(player) !== 'gone');
      if (seats.length < table.seats.length) commit(seats.length > 0 ? { ...table, seats } : null);
      return;
    }
    const { game, over } = current!;
    if (over) return;
    const away = seatedIn(table).find((player) => presenceOf(player) === 'gone');
    if (away !== undefined) {
      const outcome = game.applyEvent(table.state, { type: 'leave', player: away });
      if (outcome.ok) play(table, game, outcome.state);
      return;
    }
    if (!clock) return;
    if (clock.endsAt > now()) return wake(clock.endsAt);
    const outcome = game.applyEvent(table.state, { type: 'time-up', timer: clock.timer });
    if (outcome.ok) play(table, game, outcome.state);
  };

  /** Keeps the countdown on this browser's own clock. */
  const updateClock = () => {
    const current = playing();
    if (!current?.table.timer || current.over) {
      clock = null;
      return;
    }
    const { id, timer } = current.table;
    if (clock?.table !== id || clock.timer !== timer.id) {
      const saved = store.read('clock');
      const latest = now() + Math.min(timer.left, current.game.timer(current.table.state)!.ms);
      const isSaved = isFields(saved) && saved.table === id && saved.timer === timer.id && typeof saved.endsAt === 'number';
      // This may be an old value that has only just arrived, so the host is asked for the time left.
      clock = {
        table: id,
        timer: timer.id,
        endsAt: isSaved ? Math.min(saved.endsAt as number, latest) : latest,
        asks: 0,
        askAt: isSaved ? null : now(),
      };
      saveClock();
    }
    if (amHost() || clock.askAt === null) return;
    if (clock.askAt <= now()) {
      if (clock.asks++ >= MAX_TIME_ASKS) {
        clock.askAt = null;
        return;
      }
      if (isHere(envelope!.host)) send({ t: 'time-ask', table: id, timer: timer.id }, envelope!.host);
      clock.askAt = now() + ASK_TIME_MS;
    }
    wake(clock.askAt);
  };
  const saveClock = () => {
    if (clock) store.write('clock', { table: clock.table, timer: clock.timer, endsAt: clock.endsAt });
  };

  // Receiving.

  const onMail = (mail: Readonly<Record<string, unknown>>, from: Sender) => {
    const { box, n, table, body } = mail;
    if ((box !== 'host' && box !== 'note') || !isWhole(n, 1, Number.MAX_SAFE_INTEGER) || typeof table !== 'string') return;
    if (JSON.stringify(body ?? null).length > MAX_BODY_CHARS) return;
    // No answer means: try again. This tab may become the right one in a moment, or know more.
    if (!tabs.isActive() || isSettling()) return;
    const knows = envelope?.table?.id === table;
    if (box === 'host' && !amHost()) return;
    if (box === 'note' && !knows) return;
    if (knows && envelope?.table?.stage === 'playing' && !playing()) return;

    const line = `${from.tab} ${box}`;
    const isNew = n > (handled.get(line) ?? 0);
    const ack: Ack = { t: 'ack', box, n };
    send(ack, from.person);
    if (!isNew) return;
    handled.delete(line);
    handled.set(line, n);
    keepNewest(handled, MAX_REMEMBERED);
    if (!knows) return;
    if (box === 'host') answer(body, from.person, { tab: from.tab, n });
    else inputs.push({ table, input: { type: 'message', from: from.person, message: body } });
  };

  const onMessage = (message: unknown, from: Sender) => {
    if (disposed || !isFields(message)) return;
    const { t } = message;
    if (t === 'claim') {
      if (from.person !== me.person) return;
      tabs.receive(message, from.tab);
    } else if (t === 'mail') {
      onMail(message, from);
    } else if (t === 'ack') {
      outbox.acknowledge(message.box, message.n, from.person, envelope?.host ?? null);
    } else if (t === 'time-ask') {
      if (!clock || !amHost() || message.table !== clock.table || message.timer !== clock.timer) return;
      send({ t: 'time', table: clock.table, timer: clock.timer, left: Math.max(0, clock.endsAt - now()) }, from.person);
      return;
    } else if (t === 'time') {
      const { left } = message;
      if (clock?.askAt == null || from.person !== envelope?.host || from.tab !== envelope.tab) return;
      if (message.table !== clock.table || message.timer !== clock.timer) return;
      if (typeof left !== 'number' || !(left >= 0)) return;
      clock.askAt = null;
      // The message took a moment too, so small differences are not worth a jump on screen.
      const endsAt = now() + left;
      if (endsAt < clock.endsAt - 250) clock = { ...clock, endsAt };
      saveClock();
    } else if (isDrawingMessage(t)) {
      drawings.receive(message, from);
    } else {
      return;
    }
    run();
  };

  // One pass over everything. It runs again for as long as a pass changes something.

  const readPeople = () => {
    people = link.getPeople();
    const company = people.some(({ id, here }) => here && id !== me.person);
    if (alone && company) settledAt = now() + SETTLE_MS;
    alone = !company;
    if (isSettling()) wake(settledAt);
    let changed = false;
    for (const { id, name, here } of people) {
      if (here && !seen.has(id)) {
        seen.add(id);
        keepNewest(seen, MAX_REMEMBERED);
      }
      if (name !== null && names[id] !== name) {
        names = Object.fromEntries([...Object.entries(names).filter(([each]) => each !== id), [id, name]].slice(-MAX_REMEMBERED));
        changed = true;
      }
    }
    // A new function, so that boards show the new name.
    if (changed) nameOf = (player) => names[player] ?? NO_NAME;
    // A host that lost touch with someone may have missed what they did.
    if (alone || [...seen].some((id) => !isHere(id))) hosted = null;
  };

  const readTable = () => {
    const latest = link.getShared();
    if (!isSameShared(latest, shared)) {
      shared = latest;
      draft = null;
    }
    if (draft && !alone && !isSettling()) {
      const { table } = draft;
      link.setShared(draft as unknown as Json);
      shared = link.getShared();
      draft = null;
      if (table?.stage === 'playing') hosted = { table, defences: 0 };
    }
    envelope = draft ?? readEnvelopeOnce();
    defend();
  };
  let readFor: { shared: Shared | null; envelope: Envelope | null } = { shared: null, envelope: null };
  const readEnvelopeOnce = () => {
    if (readFor.shared !== shared) readFor = { shared, envelope: readShared(shared) };
    return readFor.envelope;
  };

  /** Puts my running game back if someone without a seat replaced it. An honest browser never does. */
  const defend = () => {
    if (!hosted || envelope === null) return;
    if (envelope.table?.id === hosted.table.id) {
      // Another player hosts it now, so it is theirs to protect.
      if (!amHost()) hosted = null;
      return;
    }
    const { table, defences } = hosted;
    hosted = null;
    const game = games.get(table.game);
    if (typeof game !== 'object' || game.result(table.state) !== null) return;
    if (seatsOf(table).players.includes(envelope.host) || defences >= MAX_DEFENCES) return;
    hosted = { table, defences: defences + 1 };
    commit({ ...table, timer: timeLeft(table, game, table.state) });
  };

  const drawView = () => {
    const current = playing();
    if (current?.table.game !== 'draw') return null;
    const state = current.table.state as unknown as DrawState;
    return { table: current.table.id, state, amDrawer: tabs.isActive() && isDrawer(state, me.person) };
  };

  let running = false;
  let again = false;
  const run = () => {
    if (disposed) return;
    again = true;
    if (running) return;
    running = true;
    try {
      for (let round = 0; again; round++) {
        again = false;
        // Never reached by honest play. It keeps a mistake from freezing the page.
        if (round >= MAX_ROUNDS) {
          wake(now() + 1_000);
          break;
        }
        wakeAt = Infinity;
        readPeople();
        tabs.update(personOf(me.person)?.tabs ?? []);
        readTable();
        if (envelope?.table) ready(envelope.table.game);
        updateClock();
        hostDuties();
        runSecrets();
        if (again) continue;
        drawings.update(drawView(), isHere);
        const host = envelope && !amHost() ? envelope.host : null;
        outbox.update(tabs.isActive() ? (envelope?.table?.id ?? null) : null, host, isHere);
      }
    } finally {
      running = false;
    }
    clearTimeout(timeout);
    if (wakeAt !== Infinity) timeout = setTimeout(run, Math.max(1, wakeAt - now()));
    publish();
  };

  // What the screens see.

  const act = (action: Json) => {
    const current = playing();
    if (!current || current.over || !tabs.isActive() || seatOf(seatsOf(current.table), me.person) < 0) return;
    if (current.game.secrets) {
      inputs.push({ table: current.table.id, input: { type: 'act', action } });
      run();
      return;
    }
    // One move at a time: the next one depends on what this one did.
    if (outbox.waiting().some(({ body }) => isFields(body) && body.what === 'move')) return;
    ask({ what: 'move', base: envelope!.move, move: action });
  };

  const onStroke = (message: StrokeMessage) => {
    if (drawings.draw(message)) run();
  };

  const readBoard = (): TableBoard | null => {
    const current = playing();
    if (!current) return null;
    const { table, game } = current;
    const isMine = tabs.isActive() && seatsOf(table).players.includes(me.person);
    return {
      state: table.state,
      me: isMine ? me.person : null,
      nameOf,
      result: readResult(game, table.state),
      endsAt: clock?.endsAt ?? null,
      memory: isMine && secretsOf === table.id ? memory : null,
      act,
      drawing: table.game === 'draw' ? drawings.get() : null,
      onStroke,
    };
  };

  const read = (): TableSnapshot => {
    const table = isDamaged() ? null : (envelope?.table ?? null);
    const seated = table !== null && seatedIn(table).includes(me.person);
    const board = table && readBoard();
    const info = table && GAMES.find(({ id }) => id === table.game)!;
    const over = board !== null && board.result !== null;
    const isSeating = table?.stage === 'seating';
    const stage = !table ? 'idle' : isSeating ? 'seating' : !board ? 'loading' : over ? 'over' : 'playing';
    const order = !table ? [] : isSeating ? table.seats : seatsOf(table as Playing).players;
    const plays = table?.stage === 'playing' && seatsOf(table).players.includes(me.person);
    return {
      stage,
      game: table?.game ?? null,
      id: table?.id ?? null,
      host: table ? envelope!.host : null,
      seats: order.map((player) => ({
        player,
        name: nameOf(player),
        presence: presenceOf(player),
        left: table !== null && !seatedIn(table).includes(player),
      })),
      seated,
      elsewhere: seated && !tabs.isActive(),
      failed: table !== null && games.get(table.game) === 'failed',
      can: {
        choose: stage === 'idle' || stage === 'over',
        sit: isSeating && !seated && order.length < info!.maxPlayers,
        stand: seated && (isSeating || stage === 'playing'),
        start: isSeating && seated && fitsPlayers(info!, order.length) && order.every(isHere),
        again: stage === 'over' && seated,
        stop: (isSeating && seated) || (plays && stage !== 'loading'),
      },
      board,
    };
  };

  let snapshot = read();
  const publish = () => {
    let next = read();
    if (next.board && snapshot.board && same(next.board, snapshot.board)) next = { ...next, board: snapshot.board };
    const { board, ...rest } = next;
    const { board: oldBoard, ...oldRest } = snapshot;
    if (board === oldBoard && JSON.stringify(rest) === JSON.stringify(oldRest)) return;
    snapshot = next;
    for (const listener of [...listeners]) listener();
  };

  /** Something the person did here, so this is the tab they play in. */
  const command = (action: () => void) => () => {
    if (disposed) return;
    tabs.claim();
    run();
    action();
    run();
  };

  const unsubscribe = [link.subscribe(run), link.onMessage(onMessage)];
  run();

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    choose: (game) =>
      command(() => {
        if (snapshot.can.choose) seat(game, [me.person]);
      })(),
    sit: command(() => ask({ what: 'sit' })),
    stand: command(() => ask({ what: 'stand' })),
    start: command(() => ask({ what: 'start' })),
    again: command(() => ask({ what: 'again' })),
    stop: command(() => ask({ what: 'stop' })),
    playHere: command(() => {}),
    flush: drawings.save,
    dispose: () => {
      if (disposed) return;
      drawings.save();
      disposed = true;
      clearTimeout(timeout);
      for (const stop of unsubscribe) stop();
      listeners.clear();
    },
  };
}
