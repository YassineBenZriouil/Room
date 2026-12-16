// Shared by the tests only. Nothing in the app imports this.
import { vi } from 'vitest';
import { GAMES, loadGame, type Game, type GameId, type Json, type PlayerId } from '../games';
import { downLine, LINES, type DotsState } from '../games/dots/rules';
import { drawerSeat, mayGuess, type DrawState } from '../games/draw/state';
import { packPoints } from '../games/draw/strokes';
import { createRandom } from '../games/random';
import { seatOf } from '../games/seats';
import type { QuizState } from '../games/quiz/state';
import { createTable, type TableEngine } from './engine';
import { SimulatedNetwork, type SimulatedTab } from './simulated';
import type { TabStorage } from './store';

const rules = new Map<GameId, Game>();
/** Real downloads do not follow fake timers, so this happens before them. */
export const loadRules = async () => {
  for (const { id } of GAMES) rules.set(id, await loadGame(id));
};

/** One tab of one browser. It survives a refresh, but the page in it does not. */
export class Page {
  readonly person: PlayerId;
  readonly world: World;
  readonly clockOffset: number;
  readonly stored = new Map<string, string>();
  link!: SimulatedTab;
  table!: TableEngine;
  changes = 0;

  constructor(world: World, person: PlayerId, clockOffset: number) {
    this.world = world;
    this.person = person;
    this.clockOffset = clockOffset;
    this.open();
  }

  open() {
    this.link = this.world.network.join(this.person, this.clockOffset);
    const storage: TabStorage = {
      getItem: (key) => this.stored.get(key) ?? null,
      setItem: (key, value) => void this.stored.set(key, value),
    };
    this.table = createTable({
      link: this.link,
      storage,
      now: this.link.now,
      random: this.world.random,
      load: (id) => Promise.resolve(rules.get(id)!),
      holdMs: this.world.network.holdMs,
    });
    this.table.subscribe(() => this.changes++);
  }

  close(goodbye = false) {
    this.table.dispose();
    this.world.network.close(this.link, goodbye);
  }

  get see() {
    return this.table.getSnapshot();
  }
  state<S>() {
    return this.see.board!.state as unknown as S;
  }
  act(action: unknown) {
    this.see.board!.act(action as Json);
  }
  saved(key: string): Record<string, unknown> {
    return JSON.parse(this.stored.get(`room.table.${key}`) ?? 'null') as Record<string, unknown>;
  }
}

export class World {
  readonly network: SimulatedNetwork;
  readonly pages: Page[] = [];
  readonly random: () => string;
  /** Every word that a drawer chose. */
  readonly words = new Set<string>();
  private stroke = 0;

  constructor(seed = 'world') {
    this.network = new SimulatedNetwork(seed);
    const source = createRandom(seed);
    this.random = () => Array.from({ length: 4 }, () => source.below(2 ** 32).toString(16).padStart(8, '0')).join('');
  }

  join(person: PlayerId, clockOffset = 0): Page {
    const page = new Page(this, person, clockOffset);
    this.pages.push(page);
    return page;
  }

  async leave(page: Page, goodbye = true) {
    page.close(goodbye);
    this.pages.splice(this.pages.indexOf(page), 1);
  }

  async refresh(page: Page, awayMs = 500) {
    page.close();
    await this.pass(awayMs);
    page.open();
  }

  pass = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
  };

  /** Lets time pass, with everyone playing if `play` is set, until something is true. */
  async until(what: () => boolean, { play = false, limitMs = 60_000, stepMs = 100 } = {}) {
    for (let time = 0; !what(); time += stepMs) {
      if (time > limitMs) throw new Error(`Still not true after ${limitMs} ms: ${what.toString()}`);
      if (play) for (const page of this.pages) this.playOnce(page);
      await this.pass(stepMs);
    }
  }

  /** The first person chooses the game, the others sit down in order, and it starts. */
  async begin(game: GameId, players: readonly Page[]) {
    await this.pass(3_000);
    players[0]!.table.choose(game);
    for (const [i, page] of players.entries()) {
      if (i > 0) page.table.sit();
      await this.until(() => this.pages.every(({ see }) => see.seats.length === i + 1));
    }
    players[0]!.table.start();
    await this.until(() => this.pages.every(({ see }) => see.stage === 'playing'));
  }

  finish = (limitMs = 1_500_000) =>
    this.until(() => this.pages.every(({ see }) => see.stage === 'over'), { play: true, limitMs, stepMs: 400 });

  /** One simple move by this person, if there is anything for them to do. */
  playOnce(page: Page) {
    const { board, game, stage } = page.see;
    if (stage !== 'playing' || !board?.me) return;
    const me = board.me;
    if (game === 'connect4') {
      const { turn, board: cells } = page.state<{ turn: number; board: (number | null)[] }>();
      // The first column with room. That always ends, with or without a winner.
      if (page.see.seats[turn]!.player === me) page.act({ column: cells.slice(0, 7).findIndex((cell) => cell === null) });
    } else if (game === 'dots') {
      const { turn, lines } = page.state<DotsState>();
      if (page.see.seats[turn]!.player !== me) return;
      const start = downLine(0, 0);
      const order = Array.from({ length: LINES }, (_, i) => (i + start) % LINES);
      page.act({ line: order.find((line) => lines[line] === null)! });
    } else if (game === 'quiz') {
      const state = page.state<QuizState>();
      if (state.phase === 'answer' && state.sealed[seatOf(state, me)] === null) {
        page.act({ type: 'answer', choice: (state.turn + seatOf(state, me)) % 4 });
      }
    } else if (game === 'draw') {
      this.playDraw(page, me);
    }
  }

  private playDraw(page: Page, me: PlayerId) {
    const state = page.state<DrawState>();
    const seat = seatOf(state, me);
    if (seat === drawerSeat(state)) {
      const memory = page.see.board!.memory as { word: string | null } | null;
      if (state.phase === 'choose' && memory && memory.word === null) page.act({ type: 'choose', index: state.turn % 3 });
      const word = (page.see.board!.memory as { word: string | null } | null)?.word;
      if (word) this.words.add(word);
      if (state.phase === 'draw') this.draw(page);
      return;
    }
    if (!mayGuess(state, seat)) return;
    // One wrong guess, then the right one after a look over the drawer's shoulder.
    const drawer = this.pages.find(({ person }) => person === state.players[drawerSeat(state)]);
    const word = (drawer?.see.board?.memory as { word: string | null } | null)?.word;
    const drawn = page.see.board!.drawing;
    if (state.tries[seat] === 0) page.act({ type: 'guess', text: 'zzz wrong' });
    else if (word && drawn && drawn.strokes.length > 2) page.act({ type: 'guess', text: word });
  }

  draw(page: Page) {
    const id = ++this.stroke;
    const points = packPoints([{ x: (id % 50) / 50, y: 0.2 }, { x: 0.5, y: (id % 30) / 30 }]);
    const { turn } = page.state<DrawState>();
    page.see.board!.onStroke({ type: 'points', turn, id, size: 1, erase: false, points });
  }
}
