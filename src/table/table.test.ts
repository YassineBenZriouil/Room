import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameId, Json } from '../games';
import { drawerSeat, type DrawState } from '../games/draw/state';
import { replayMessages } from '../games/draw/strokes';
import type { Connect4State } from '../games/connect4/rules';
import { createRandom } from '../games/random';
import { PEOPLE, textsIn } from '../games/testing';
import type { QuizState } from '../games/quiz/state';
import type { Envelope, Playing } from './envelope';
import { loadRules, World, type Page } from './testWorld';

const [ANA, SAM, ZOE, MAX] = PEOPLE as [string, string, string, string];

let world: World;
beforeAll(loadRules);
beforeEach(() => {
  vi.useFakeTimers();
  world = new World();
});
afterEach(() => {
  for (const page of world.pages) page.table.dispose();
  world.network.stop();
  vi.useRealTimers();
});

const envelopeOf = (page: Page) => page.link.getShared()!.value as Envelope;
const tableOf = (page: Page) => envelopeOf(page).table as Playing;
const hosts = () => world.pages.filter((page) => envelopeOf(page).tab === page.link.me.tab);

/** Everyone sees the same table, and there is one host. */
function expectAgreement() {
  const [first, ...others] = world.pages;
  for (const page of others) expect(page.link.getShared()?.value).toEqual(first!.link.getShared()?.value);
  for (const page of others) expect(page.see.stage).toBe(first!.see.stage);
  expect(hosts().length).toBeLessThanOrEqual(1);
}

const isAgreed = () => new Set(world.pages.map((page) => JSON.stringify(envelopeOf(page)))).size === 1;

/** The page of the player on turn in Connect 4. */
const pageOnTurn = () => {
  const { turn, players } = world.pages[0]!.state<Connect4State>();
  return world.pages.find(({ person, see }) => person === players[turn] && see.board?.me === person)!;
};
const discs = (page: Page) => page.state<Connect4State>().board.filter((cell) => cell !== null).length;

const drawerPage = () => {
  const state = world.pages[0]!.state<DrawState>();
  return world.pages.find(({ person }) => person === state.players[drawerSeat(state)])!;
};
const beginDrawing = async (pages: Page[]) => {
  await world.begin('draw', pages);
  drawerPage().act({ type: 'choose', index: 0 });
  await world.until(() => world.pages.every((page) => page.state<DrawState>().phase === 'draw'));
  return drawerPage();
};
const wordOf = (page: Page) => (page.see.board!.memory as { word: string }).word;

/** No one but the drawer received the word while their turn was still going. */
function expectWordsKept() {
  expect(world.words.size).toBeGreaterThan(0);
  const shown = new Map<string, Set<string>>();
  for (const { to, from, data } of world.network.log) {
    const known = shown.get(to.tab) ?? new Set<string>();
    shown.set(to.tab, known);
    const texts = textsIn(data);
    const fields = JSON.stringify(data);
    const pastWords = (((data as unknown as Envelope).table as Playing | null)?.state as unknown as DrawState | undefined)?.pastWords ?? [];
    // A guess is the guesser's own text, and goes only to the drawer.
    const isGuess = fields.includes('"type":"guess"');
    const isReveal = fields.includes('"type":"reveal"') || fields.includes('"phase":"reveal"') || fields.includes('"phase":"over"');
    for (const word of world.words) {
      if (!texts.includes(word)) continue;
      if (isReveal || pastWords.includes(word)) known.add(word);
      else if (!isGuess) expect(known, `${word} from ${from.person} to ${to.person}`).toContain(word);
    }
  }
}

describe('whole games', () => {
  it.each<[GameId, number]>([
    ['connect4', 2],
    ['dots', 4],
    ['draw', 3],
    ['quiz', 4],
  ])('%s with %i players and clocks that disagree', async (game, count) => {
    const offsets = [0, 4_000, -3_000, 2_000];
    const pages = PEOPLE.slice(0, count).map((person, i) => world.join(person, offsets[i]));
    if (count < 4) world.join(MAX, 1_000);
    await world.begin(game, pages);
    await world.finish();
    await world.pass(2_000);
    expectAgreement();
    const { result } = pages[0]!.see.board!;
    expect(result?.reason).toBe('finished');
    for (const page of world.pages) expect(page.see.board!.result).toEqual(result);
    if (game === 'draw') {
      expect(result!.scores!.every(({ score }) => score > 0)).toBe(true);
      expectWordsKept();
    }
    if (game === 'quiz') expect(result!.scores!.reduce((sum, { score }) => sum + score, 0)).toBeGreaterThan(0);
    // A finished game is quiet: only the slow sync of the network itself goes on.
    const before = world.network.log.filter(({ kind }) => kind === 'message').length;
    await world.pass(120_000);
    expect(world.network.log.filter(({ kind }) => kind === 'message').length).toBe(before);
  });

  it.each<[GameId, string]>(
    (['connect4', 'dots', 'draw', 'quiz'] as const).flatMap((game) =>
      ['one', 'two', 'three'].map((seed): [GameId, string] => [game, seed]),
    ),
  )('%s on a bad network (%s)', async (game, seed) => {
    world.network.stop();
    world = new World(seed);
    world.network.conditions = { minDelayMs: 20, maxDelayMs: 700, drop: 0.15, duplicate: 0.2 };
    const pages = PEOPLE.slice(0, game === 'connect4' ? 2 : 3).map((person) => world.join(person));
    world.join(MAX);
    await world.begin(game, pages);
    await world.finish();
    await world.pass(40_000);
    expectAgreement();
    expect(pages[0]!.see.board!.result?.reason).toBe('finished');
    if (game === 'draw') expectWordsKept();
  });

  it('keeps every envelope far below the limit of the network', async () => {
    const pages = PEOPLE.map((person) => world.join(person));
    for (const game of ['dots', 'draw', 'quiz'] as const) {
      await world.begin(game, pages);
      await world.finish();
      pages[0]!.table.stop();
      await world.until(() => pages.every(({ see }) => see.stage === 'idle'));
    }
    const sizes = world.network.log.filter(({ kind }) => kind === 'shared').map(({ data }) => JSON.stringify(data).length);
    expect(Math.max(...sizes)).toBeLessThan(6_000);
  });
});

describe('the lobby', () => {
  it('shows a game chosen while alone to a person who comes later', async () => {
    const ana = world.join(ANA);
    ana.table.choose('quiz');
    expect(ana.see).toMatchObject({ stage: 'seating', game: 'quiz', seated: true });
    const sam = world.join(SAM);
    await world.until(() => sam.see.stage === 'seating');
    expect(sam.see.can).toEqual({ choose: false, sit: true, stand: false, start: false, again: false, stop: false });
    expect(sam.see.seats).toEqual([{ player: ANA, name: 'Ana', presence: 'here', left: false }]);
  });

  it('settles on one game when two people choose at the same moment', async () => {
    const pages = PEOPLE.map((person) => world.join(person));
    await world.pass(3_000);
    pages[0]!.table.choose('connect4');
    pages[1]!.table.choose('quiz');
    expect(pages[0]!.see.game).not.toBe(pages[1]!.see.game);
    await world.pass(1_000);
    expectAgreement();
    expect(hosts()).toHaveLength(1);
    expect(pages[0]!.see.seats).toHaveLength(1);
    pages[2]!.table.sit();
    await world.until(() => pages.every(({ see }) => see.seats.length === 2));
  });

  it('settles when a game is chosen and "Play again" is pressed at the same moment', async () => {
    const [ana, sam, zoe] = [ANA, SAM, ZOE].map((person) => world.join(person)) as [Page, Page, Page];
    await world.begin('connect4', [ana, sam]);
    await world.finish();
    zoe.table.choose('quiz');
    ana.table.again();
    await world.pass(2_000);
    expectAgreement();
  });

  it('refuses a fifth seat, a start by a watcher and a start with too few people', async () => {
    const [ana, sam, zoe] = [ANA, SAM, ZOE].map((person) => world.join(person)) as [Page, Page, Page];
    await world.pass(3_000);
    ana.table.choose('connect4');
    ana.table.start();
    await world.pass(1_000);
    expect(ana.see.stage).toBe('seating');
    sam.table.sit();
    await world.until(() => zoe.see.seats.length === 2);
    expect(zoe.see.can.sit).toBe(false);
    zoe.table.sit();
    zoe.table.start();
    zoe.table.stop();
    await world.pass(1_000);
    expect(zoe.see).toMatchObject({ stage: 'seating', seated: false });
    expect(zoe.see.seats).toHaveLength(2);
  });

  it('passes the lobby on when the host stands up, and closes it with the last seat', async () => {
    const [ana, sam] = [world.join(ANA), world.join(SAM)];
    await world.pass(3_000);
    ana.table.choose('dots');
    await world.pass(100);
    sam.table.sit();
    await world.pass(500);
    ana.table.stand();
    await world.until(() => ana.see.host === SAM);
    expect(ana.see.seats.map(({ player }) => player)).toEqual([SAM]);
    sam.table.stand();
    await world.until(() => ana.see.stage === 'idle' && sam.see.stage === 'idle');
  });
});

describe('moves', () => {
  let ana: Page;
  let sam: Page;
  let zoe: Page;
  beforeEach(async () => {
    [ana, sam, zoe] = [ANA, SAM, ZOE].map((person) => world.join(person)) as [Page, Page, Page];
    await world.begin('connect4', [ana, sam]);
  });
  const mail = (n: number, move: Json, base = envelopeOf(ana).move): Json => ({
    t: 'mail', box: 'host', n, table: tableOf(ana).id, body: { what: 'move', base, move },
  });

  it('applies a repeated or late move only once', async () => {
    // Ana hosts. Make it Sam's turn first.
    if (pageOnTurn() === ana) ana.act({ column: 0 });
    await world.pass(200);
    const count = discs(sam);
    sam.act({ column: 3 });
    await world.pass(200);
    const sent = world.network.log.findLast(({ from, data }) => from.person === SAM && JSON.stringify(data).includes('"column":3'))!;
    for (let i = 0; i < 3; i++) sam.link.send(sent.data, ANA);
    await world.pass(200);
    expect(discs(sam)).toBe(count + 1);
    ana.act({ column: 0 });
    await world.pass(200);
    // It is Sam's turn again, so without the checks the old move would be legal.
    sam.link.send(sent.data, ANA);
    await world.pass(200);
    expect(discs(sam)).toBe(count + 2);
    sam.act({ column: 3 });
    await world.pass(200);
    expect(discs(sam)).toBe(count + 3);
    ana.act({ column: 0 });
    await world.pass(200);
    sam.link.send({ ...(sent.data as object), n: 999 } as Json, ANA);
    await world.pass(200);
    expect(discs(sam)).toBe(count + 4);
  });

  it('refuses moves from watchers, whatever they claim, and events from anyone', async () => {
    const before = JSON.stringify(tableOf(ana));
    const id = tableOf(ana).id;
    zoe.link.send(mail(1, { column: 1 }), null);
    zoe.link.send({ ...(mail(2, { column: 1 }) as object), from: SAM, player: SAM } as Json, ANA);
    for (const [n, body] of [
      [3, { what: 'leave', player: ANA }],
      [4, { what: 'move', base: envelopeOf(ana).move, move: { type: 'leave', player: ANA } }],
      [5, { what: 'event', type: 'leave', player: ANA }],
      [6, null],
      [7, { what: 'stop' }],
      [8, { what: 'again' }],
    ] as [number, Json][]) {
      for (const page of [sam, zoe]) {
        if (n === 7 && page === sam) continue;
        page.link.send({ t: 'mail', box: 'host', n: n + 100, table: id, body }, null);
      }
    }
    for (const junk of [null, 7, 'x', [], {}, { t: 'mail' }, { t: 'ack' }, { t: 'time', left: 'x' }, { t: 'claim', at: 1e15 }]) {
      zoe.link.send(junk as Json, null);
    }
    await world.pass(2_000);
    expect(JSON.stringify(tableOf(ana))).toBe(before);
    expectAgreement();
  });

  it('refuses shared values from anyone but the host or a player', async () => {
    world.network.modify(zoe.link);
    const real = envelopeOf(ana);
    const table = real.table as Playing;
    const state = { ...(table.state as object), board: Array(42).fill(0) } as Json;
    const fake = { ...real, move: real.move + 50, table: { ...table, state } } as unknown as Json;
    zoe.link.setShared(fake);
    zoe.link.setShared({ ...(fake as object), host: ZOE, tab: zoe.link.me.tab } as Json);
    await world.pass(500);
    for (const page of [ana, sam]) expect(page.link.getShared()!.value).toEqual(real);
    // Replacing the whole table is possible for a moment, but the host puts the game back.
    zoe.link.setShared({ ...(real as object), host: ZOE, tab: zoe.link.me.tab, table: null } as Json);
    await world.pass(500);
    for (const page of [ana, sam]) expect(page.see).toMatchObject({ stage: 'playing', id: table.id });
    expect(tableOf(sam).state).toEqual(table.state);
    await world.finish();
  });

  it('ignores a damaged state and lets people choose again', async () => {
    world.network.modify(sam.link);
    const real = envelopeOf(ana);
    const table = { ...(real.table as Playing), state: { players: [ANA, SAM], left: [false, false], board: 'x' } };
    sam.link.setShared({ ...real, host: SAM, tab: sam.link.me.tab, table } as unknown as Json);
    await world.pass(500);
    expect(zoe.see).toMatchObject({ stage: 'idle', board: null });
    zoe.table.choose('quiz');
    await world.until(() => world.pages.every(({ see }) => see.game === 'quiz'));
  });
});

describe('people who come and go', () => {
  it('shows the game to someone who comes late', async () => {
    const [ana, sam] = [world.join(ANA), world.join(SAM)];
    await world.begin('connect4', [ana, sam]);
    await world.until(() => discs(ana) === 5, { play: true });
    const zoe = world.join(ZOE);
    await world.until(() => zoe.see.stage === 'playing');
    expect(zoe.see).toMatchObject({ seated: false, elsewhere: false, board: { me: null } });
    expect(zoe.see.board!.state).toEqual(ana.see.board!.state);
    await world.finish();
    expect(zoe.see.board!.result).toEqual(ana.see.board!.result);
  });

  it.each(['connect4', 'dots', 'draw', 'quiz'] as const)('goes on after each player refreshes: %s', async (game) => {
    const pages = [ANA, SAM].map((person) => world.join(person));
    world.join(ZOE);
    await world.begin(game, pages);
    for (const page of pages) {
      for (let i = 0; i < 8; i++) {
        for (const each of world.pages) world.playOnce(each);
        await world.pass(300);
      }
      const { id } = page.see;
      await world.refresh(page);
      await world.until(() => page.see.stage !== 'idle' && page.see.stage !== 'loading');
      expect(page.see).toMatchObject({ id, seated: true, elsewhere: false, board: { me: page.person } });
      await world.pass(5_000);
      expectAgreement();
    }
    await world.finish();
    expect(pages[0]!.see.board!.result!.reason).toBe('finished');
  });

  it('hands over in seat order when the host leaves', async () => {
    const [ana, sam, zoe, max] = PEOPLE.map((person) => world.join(person)) as [Page, Page, Page, Page];
    // Seats: Ana, Zoe, Sam. Max watches.
    await world.begin('dots', [ana, zoe, sam]);
    expect(max.see.host).toBe(ANA);
    await world.leave(ana);
    await world.until(() => [sam, zoe, max].every(({ see }) => see.host === ZOE && see.seats[0]!.left));
    expect(max.see.seats.map(({ left }) => left)).toEqual([true, false, false]);
    await world.leave(zoe);
    await world.until(() => max.see.stage === 'over');
    expect(max.see.host).toBe(SAM);
    expect(max.see.board!.result).toMatchObject({ winners: [SAM], reason: 'left' });
  });

  it('hands over after a short wait when the host only vanishes, and keeps the seat', async () => {
    const pages = [ANA, SAM, ZOE].map((person) => world.join(person)) as [Page, Page, Page];
    const [ana, sam, zoe] = pages;
    await world.begin('quiz', pages);
    world.network.offline(ana.link);
    await world.pass(2_000);
    expect(sam.see.host).toBe(ANA);
    expect(sam.see.seats[0]!.presence).toBe('held');
    await world.pass(2_000);
    expect(zoe.see.host).toBe(SAM);
    await world.pass(6_000);
    world.network.online(ana.link);
    await world.pass(4_000);
    expectAgreement();
    expect(ana.see).toMatchObject({ host: SAM, seated: true });
    expect(ana.see.seats[0]).toMatchObject({ presence: 'here', left: false });
    await world.finish();
  });

  it('gives a seat up for good after the hold time', async () => {
    const pages = [ANA, SAM, ZOE].map((person) => world.join(person)) as [Page, Page, Page];
    const [ana, sam, zoe] = pages;
    await world.begin('dots', pages);
    world.network.offline(sam.link);
    await world.until(() => ana.see.seats[1]!.left, { limitMs: 16_000 });
    await world.pass(100);
    expect(zoe.see.seats[1]!.left).toBe(true);
    // Sam was the one offline, so the game of the others counts and not his.
    await world.pass(5_000);
    world.network.online(sam.link);
    await world.pass(5_000);
    expectAgreement();
    expect(sam.see).toMatchObject({ stage: 'playing', seated: false });
    expect(ana.see.seats.map(({ left }) => left)).toEqual([false, true, false]);
    await world.finish();
  });

  it('ends a game of two when the other one is gone, also for the one who comes back', async () => {
    const [ana, sam] = [world.join(ANA), world.join(SAM)];
    await world.begin('connect4', [ana, sam]);
    world.network.offline(ana.link);
    await world.pass(10_000);
    expect(sam.see.stage).toBe('playing');
    await world.pass(6_000);
    expect(sam.see).toMatchObject({ stage: 'over', board: { result: { winners: [SAM], reason: 'left' } } });
    world.network.online(ana.link);
    await world.pass(5_000);
    expectAgreement();
  });

  it('clears a game that nobody is left to play', async () => {
    const [ana, sam] = [world.join(ANA), world.join(SAM)];
    const [zoe, max] = [world.join(ZOE), world.join(MAX)];
    await world.begin('connect4', [ana, sam]);
    world.network.close(ana.link, true);
    world.network.close(sam.link, true);
    ana.table.dispose();
    sam.table.dispose();
    world.pages.splice(0, 2);
    await world.until(() => zoe.see.stage === 'idle' && max.see.stage === 'idle');
  });

  it('plays in one tab, and moves to another one on request', async () => {
    const [ana, sam] = [world.join(ANA), world.join(SAM)];
    await world.begin('quiz', [ana, sam]);
    const second = world.join(ANA);
    await world.until(() => second.see.stage === 'playing');
    await world.pass(6_000);
    expect(second.see).toMatchObject({ seated: true, elsewhere: true, board: { me: null } });
    expect(ana.see.elsewhere).toBe(false);
    // A refresh keeps the game in the first tab.
    await world.refresh(ana, 1_000);
    await world.pass(6_000);
    expect([ana.see.elsewhere, second.see.elsewhere]).toEqual([false, true]);
    second.table.playHere();
    await world.pass(4_000);
    expect([ana.see.elsewhere, second.see.elsewhere]).toEqual([true, false]);
    expectAgreement();
    second.act({ type: 'answer', choice: 2 });
    await world.pass(1_000);
    expect(second.see.board!.memory).toMatchObject({ choice: 2 });
    expect(sam.state<QuizState>().sealed[0]).not.toBeNull();
  });
});

describe('anything can happen', () => {
  const seeds = Array.from({ length: Number(import.meta.env.VITE_SOAK ?? 8) }, (_, i) => `chaos ${i}`);
  it.each(seeds)('people refresh, drop and return at random, and the table still settles (%s)', async (seed) => {
    world.network.stop();
    world = new World(seed);
    world.network.budget = 60_000;
    const { below } = createRandom(seed);
    const game = (['connect4', 'dots', 'draw', 'quiz'] as const)[below(4)]!;
    world.network.conditions = { minDelayMs: 10, maxDelayMs: 300, drop: 0.05, duplicate: 0.1 };
    const pages = PEOPLE.map((person) => world.join(person));
    await world.begin(game, pages.slice(0, game === 'connect4' ? 2 : 4));
    for (let i = 0; i < 10; i++) {
      const page = pages[below(4)]!;
      const what = below(3);
      if (what === 0) await world.refresh(page, below(6_000));
      else if (what === 1) {
        world.network.offline(page.link);
        await world.pass(below(20_000));
        world.network.online(page.link);
      } else world.network.cut(page.link, pages[below(4)]!.link);
      for (let step = below(20); step > 0; step--) {
        for (const each of pages) world.playOnce(each);
        await world.pass(500);
      }
    }
    for (const page of pages) world.network.online(page.link);
    await world.pass(5_000);
    // A lost change is noticed at the next sync.
    await world.until(isAgreed);
    expectAgreement();
    if (pages[0]!.see.stage === 'playing') await world.finish();
    await world.pass(5_000);
    // A lost change is noticed at the next sync.
    await world.until(isAgreed);
    expectAgreement();
    // Whatever happened, a new game can begin.
    pages[3]!.table.choose('quiz');
    await world.until(() => pages.every(({ see }) => see.stage === 'seating' && see.game === 'quiz'));
    expect(world.network.log.length).toBeLessThan(40_000);
  });
});

describe('countdowns', () => {
  it('end at the same moment on clocks that disagree, also for a late joiner and a new host', async () => {
    const [ana, sam, zoe] = [world.join(ANA, 4_000), world.join(SAM, -4_000), world.join(ZOE)] as [Page, Page, Page];
    await world.begin('quiz', [ana, sam, zoe]);
    const started = Date.now();
    await world.pass(8_000);
    const max = world.join(MAX, 3_000);
    await world.pass(3_000);
    const ends = () => world.pages.map((page) => page.see.board!.endsAt! - page.clockOffset - started);
    for (const end of ends()) expect(Math.abs(end - 20_000)).toBeLessThan(400);
    await world.leave(ana);
    await world.pass(1_000);
    for (const end of ends()) expect(Math.abs(end - 20_000)).toBeLessThan(400);
    await world.pass(20_100 - (Date.now() - started));
    expect(max.state<QuizState>().phase).not.toBe('answer');
  });

  it('do not start again when the host refreshes', async () => {
    const [ana, sam] = [world.join(ANA), world.join(SAM)];
    await world.begin('quiz', [ana, sam]);
    const end = ana.see.board!.endsAt!;
    await world.pass(9_000);
    await world.refresh(ana);
    await world.until(() => ana.see.stage === 'playing');
    expect(ana.see.board!.endsAt).toBe(end);
    await world.pass(end - Date.now() + 300);
    expect(sam.state<QuizState>().phase).not.toBe('answer');
  });
});

describe('secrets', () => {
  it('"Play again" starts with a new secret and empty memory', async () => {
    const pages = [ANA, SAM].map((person) => world.join(person)) as [Page, Page];
    await world.begin('draw', pages);
    const first = pages.map((page) => page.saved('secrets'));
    await world.finish();
    const { id } = pages[0].see;
    pages[1].table.again();
    await world.until(() => pages.every(({ see }) => see.stage === 'playing' && see.id !== id));
    pages.forEach((page, i) => {
      const { secret, table } = page.saved('secrets');
      expect(table).toBe(page.see.id);
      expect(secret).toMatch(/^[0-9a-f]{32}$/);
      expect(secret).not.toBe(first[i]!.secret);
    });
    expect(pages[0].saved('secrets').secret).not.toBe(pages[1].saved('secrets').secret);
    for (const page of pages) {
      const memory = page.see.board!.memory as { word: null } | null;
      if (memory) expect(memory.word).toBeNull();
    }
  });

  it('never leave the browser that made them', async () => {
    const pages = [ANA, SAM, ZOE].map((person) => world.join(person));
    for (const game of ['draw', 'quiz'] as const) {
      await world.begin(game, pages);
      const secrets = pages.map((page) => page.saved('secrets').secret as string);
      await world.finish();
      const sent = JSON.stringify(world.network.log);
      for (const secret of secrets) expect(sent).not.toContain(secret);
      pages[0]!.table.stop();
      await world.pass(500);
    }
  });

  it('a guess goes to the drawer only, and is not shown to a host who is guessing too', async () => {
    const pages = PEOPLE.map((person) => world.join(person));
    const drawer = await beginDrawing(pages);
    const guesser = pages.find((page) => page !== drawer && page.person !== page.see.host)!;
    const start = world.network.log.length;
    guesser.act({ type: 'guess', text: wordOf(drawer) });
    await world.pass(1_000);
    const got = world.network.log.slice(start).filter(({ data }) => textsIn(data).includes(wordOf(drawer)));
    expect(got.map(({ to }) => to.person)).toEqual([drawer.person]);
    const state = drawer.state<DrawState>();
    expect(state.guessed).toEqual([state.players.indexOf(guesser.person)]);
  });

  it('saves the word before the host hears about it, and keeps it through a refresh', async () => {
    const pages = [ANA, SAM, ZOE].map((person) => world.join(person));
    await world.begin('draw', pages);
    const drawer = drawerPage();
    drawer.act({ type: 'choose', index: 1 });
    const { word } = drawer.saved('secrets').memory as { word: string };
    expect(word).toBe(wordOf(drawer));
    await world.refresh(drawer);
    await world.until(() => drawer.see.stage === 'playing' && drawer.state<DrawState>().phase === 'draw');
    expect(wordOf(drawer)).toBe(word);
    const guesser = pages.find((page) => page !== drawer)!;
    await world.pass(5_000);
    guesser.act({ type: 'guess', text: word });
    await world.pass(1_500);
    expect(drawer.state<DrawState>().guessed).toHaveLength(1);
  });
});

describe('private messages and verdicts', () => {
  it('count once when they are repeated, also by a new host', async () => {
    const pages = PEOPLE.map((person) => world.join(person));
    let drawer = await beginDrawing(pages);
    while (drawer.person === ANA) {
      drawer.act({ type: 'skip' });
      await world.until(() => pages[0]!.state<DrawState>().phase === 'choose', { limitMs: 10_000 });
      drawer = drawerPage();
      drawer.act({ type: 'choose', index: 0 });
      await world.until(() => pages.every((page) => page.state<DrawState>().phase === 'draw'));
    }
    const guesser = pages.find((page) => page !== drawer && page.person !== ANA)!;
    guesser.act({ type: 'guess', text: 'zzz' });
    await world.pass(500);
    const sentBy = (page: Page, text: string) =>
      world.network.log.findLast(({ from, kind, data }) => kind === 'message' && from === page.link.me && JSON.stringify(data).includes(text))!.data;
    const tries = () => drawer.state<DrawState>().tries.reduce((sum, each) => sum + each, 0);
    expect(tries()).toBe(1);
    guesser.link.send(sentBy(guesser, '"type":"guess"'), drawer.person);
    await world.pass(500);
    expect(tries()).toBe(1);

    const verdict = sentBy(drawer, '"type":"verdict"');
    await world.leave(pages[0]!);
    await world.until(() => drawer.see.host !== ANA);
    expect(drawer.see.host).not.toBe(drawer.person);
    drawer.link.send(verdict, null);
    await world.pass(500);
    expect(tries()).toBe(1);
  });

  it('are handled by one tab of the drawer, so a second tab does not end the turn', async () => {
    const drawer = await beginDrawing([ANA, SAM, ZOE].map((person) => world.join(person)));
    const word = wordOf(drawer);
    const second = world.join(drawer.person);
    await world.pass(10_000);
    expect(second.see).toMatchObject({ elsewhere: true, board: { memory: null, me: null } });
    expect(second.saved('secrets')).toBeNull();
    expect(drawer.state<DrawState>().phase).toBe('draw');
    expect(wordOf(drawer)).toBe(word);
  });
});

describe('the drawing', () => {
  const expectSameDrawing = (drawer: Page) => {
    const { drawing } = drawer.see.board!;
    expect(drawing!.strokes.length).toBeGreaterThan(0);
    for (const page of world.pages) expect(page.see.board!.drawing).toEqual(drawing);
  };

  it('reaches everyone live, and a late joiner in full', async () => {
    const drawer = await beginDrawing([ANA, SAM, ZOE].map((person) => world.join(person)));
    for (let i = 0; i < 40; i++) world.draw(drawer);
    drawer.see.board!.onStroke({ type: 'undo', turn: drawer.state<DrawState>().turn });
    await world.pass(100);
    expect(drawer.see.board!.drawing!.strokes).toHaveLength(39);
    expectSameDrawing(drawer);
    const late = world.join(MAX);
    await world.until(() => late.see.stage === 'playing');
    world.draw(drawer);
    await world.pass(2_500);
    expect(late.see.board!.drawing!.strokes).toHaveLength(40);
    expectSameDrawing(drawer);
  });

  it('heals when messages are lost, repeated or late', async () => {
    const drawer = await beginDrawing([ANA, SAM, ZOE].map((person) => world.join(person)));
    world.network.conditions = { minDelayMs: 10, maxDelayMs: 400, drop: 0.2, duplicate: 0.3 };
    for (let i = 0; i < 60; i++) {
      world.draw(drawer);
      if (i % 9 === 8) drawer.see.board!.onStroke({ type: 'undo', turn: 0 });
      await world.pass(100);
    }
    await world.pass(15_000);
    expectSameDrawing(drawer);
  });

  it('stays when the drawer refreshes', async () => {
    const drawer = await beginDrawing([ANA, SAM, ZOE].map((person) => world.join(person)));
    for (let i = 0; i < 5; i++) world.draw(drawer);
    await world.pass(1_000);
    // Not saved yet when the page closes without "pagehide", which the others have received.
    const before = drawer.see.board!.drawing!;
    await world.refresh(drawer);
    await world.until(() => drawer.see.stage === 'playing');
    expect(drawer.see.board!.drawing).toEqual(before);
    world.draw(drawer);
    await world.pass(3_000);
    expect(drawer.see.board!.drawing!.strokes).toHaveLength(6);
    expectSameDrawing(drawer);
  });

  it('takes strokes from the drawer only', async () => {
    const pages = [ANA, SAM, ZOE].map((person) => world.join(person));
    const drawer = await beginDrawing(pages);
    world.draw(drawer);
    await world.pass(200);
    const forger = pages.find((page) => page !== drawer)!;
    const { turn } = drawer.state<DrawState>();
    const table = drawer.see.id!;
    const message = { type: 'clear', turn };
    forger.link.send({ t: 'ink', table, turn, n: 2, message }, null);
    forger.link.send({ t: 'ink-head', table, turn, count: 9 }, null);
    const messages = replayMessages({ turn, strokes: [] }) as unknown as Json;
    forger.link.send({ t: 'ink-all', table, turn, count: 9, part: 0, of: 1, messages }, null);
    forger.see.board!.onStroke({ type: 'clear', turn });
    await world.pass(1_000);
    expect(drawer.see.board!.drawing!.strokes).toHaveLength(1);
    expectSameDrawing(drawer);
  });
});

describe('the snapshot', () => {
  it('stays the same object until something changes, with stable callbacks', async () => {
    const [ana, sam] = [world.join(ANA), world.join(SAM)];
    await world.begin('connect4', [ana, sam]);
    await world.pass(5_000);
    const before = sam.see;
    const changes = sam.changes;
    await world.pass(60_000);
    expect(sam.see).toBe(before);
    expect(sam.changes).toBe(changes);
    pageOnTurn().act({ column: 2 });
    await world.pass(200);
    expect(sam.see).not.toBe(before);
    expect(sam.see.board!.act).toBe(before.board!.act);
    expect(sam.see.board!.nameOf).toBe(before.board!.nameOf);
    expect(sam.see.board!.nameOf(ANA)).toBe('Ana');
  });

  it('works without storage', async () => {
    const pages = [ANA, SAM].map((person) => world.join(person));
    for (const page of pages) page.stored.set = () => { throw new Error('Storage is full.'); };
    await world.begin('quiz', pages);
    await world.finish();
    expectAgreement();
  });
});
