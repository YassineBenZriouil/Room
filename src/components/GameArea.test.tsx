import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as reloading from '../app/reload';
import type { AnyBoard } from '../boards';
import * as boards from '../boards';
import { GAMES, loadGame } from '../games';
import { PEOPLE } from '../games/testing';
import { createTable, type TableEngine } from '../table';
import { SimulatedNetwork, type SimulatedTab } from '../table/simulated';
import GameArea from './GameArea';

const [ANA, SAM, ZOE] = PEOPLE as [string, string, string];
const loaded = new Map<string, AnyBoard>();

let network: SimulatedNetwork;
let engines: TableEngine[];
const links = new Map<TableEngine, SimulatedTab>();

const open = (person: string) => {
  const link = network.join(person);
  const kept = new Map<string, string>();
  const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
  const engine = createTable({ link, storage });
  links.set(engine, link);
  engines.push(engine);
  return engine;
};
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const press = async (name: string | RegExp) => {
  const button = screen.getByRole('button', { name });
  button.focus();
  fireEvent.click(button);
  await pass(200);
};
const has = (name: string) => screen.queryByRole('button', { name }) !== null;

// Real downloads do not follow fake timers, so everything is in the cache before they start.
beforeAll(async () => {
  for (const { id } of GAMES) {
    await loadGame(id);
    loaded.set(id, await boards.loadBoard(id));
  }
});
beforeEach(() => {
  vi.useFakeTimers();
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  vi.spyOn(boards, 'loadBoard').mockImplementation((id) => Promise.resolve(loaded.get(id)!));
  network = new SimulatedNetwork();
  engines = [];
});
afterEach(() => {
  cleanup();
  for (const engine of engines) engine.dispose();
  network.stop();
  vi.useRealTimers();
});

describe('the game area', () => {
  it('shows every game with its players and how it fits the people here', async () => {
    const ana = open(ANA);
    const { rerender } = render(<GameArea engine={ana} present={1} />);
    const games = () => within(screen.getByRole('list', { name: 'Games' })).getAllByRole('button').map((each) => each.textContent);
    expect(games()).toHaveLength(4);
    expect(games()[0]).toContain('2 playersNeeds one more person');
    rerender(<GameArea engine={ana} present={3} />);
    expect(games()[0]).toContain('2 play, the others watch');
    expect(games()[1]).toContain('2 to 4 playersFits all 3 of you');
  });

  it('goes from the picker to seats, a game, its result and another game, and keeps the focus', async () => {
    const ana = open(ANA);
    const sam = open(SAM);
    render(<GameArea engine={ana} present={2} />);
    await pass(3_000);
    await press(/^Connect 4/);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Connect 4' }));
    expect(screen.getByRole('button', { name: 'Start' }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getAllByRole('listitem').map((each) => each.textContent)).toEqual(['1Ana', '2Free seat']);
    act(() => sam.sit());
    await pass(200);
    expect(screen.getByText('Connect 4. Ana and Sam have a seat.')).toBeTruthy();
    await press('Start');
    expect(document.querySelector('.c4')).toBeTruthy();
    expect(document.activeElement).not.toBe(document.body);

    const board = document.querySelector('.c4');
    for (let i = 0; i < 60 && ana.getSnapshot().stage === 'playing'; i++) {
      for (const engine of [ana, sam]) {
        const { state, act: play, me } = engine.getSnapshot().board!;
        const { turn, players, board: cells } = state as unknown as { turn: number; players: string[]; board: unknown[] };
        if (players[turn] !== me) continue;
        if (engine === sam) act(() => play({ column: cells.slice(0, 7).indexOf(null) }));
        else fireEvent.click(screen.getByRole('button', { name: new RegExp(`^Column ${cells.slice(0, 7).indexOf(null) + 1},`) }));
        await pass(100);
      }
    }
    expect(ana.getSnapshot().stage).toBe('over');
    // The same board shows the end, so nothing is mounted or read out twice.
    expect(document.querySelector('.c4')).toBe(board);
    await press('Choose another game');
    expect(screen.getByRole('list', { name: 'Games' })).toBeTruthy();
    await press('Choose another game');
    await press('Play again');
    expect(ana.getSnapshot().stage).toBe('playing');
    expect(document.querySelector('.c4')).not.toBe(board);

    await press('Stop');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Stop for everyone' }));
    await press('Keep playing');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Stop' }));
    await press('Stop');
    await press('Stop for everyone');
    expect(screen.getByRole('heading', { name: 'Play a game' })).toBe(document.activeElement);
    expect(sam.getSnapshot().stage).toBe('idle');
  });

  it('lets people watch, and says who is reconnecting', async () => {
    const [ana, sam, zoe] = [open(ANA), open(SAM), open(ZOE)];
    render(<GameArea engine={zoe} present={3} />);
    await pass(3_000);
    act(() => ana.choose('connect4'));
    await pass(100);
    expect(screen.getByText('Connect 4. Ana has a seat.')).toBeTruthy();
    act(() => sam.sit());
    await pass(100);
    expect(screen.getByText('All seats are taken. You can watch.')).toBeTruthy();
    act(() => ana.start());
    await pass(100);
    expect(screen.getByText('Watching')).toBeTruthy();
    expect(has('Stop') || has('Give up seat')).toBe(false);
    act(() => network.offline(links.get(sam)!));
    await pass(1_000);
    expect(screen.getByText('Sam is reconnecting. The seat is kept for a short time.')).toBeTruthy();
  });

  it('offers to play here when another tab plays', async () => {
    const [ana, sam] = [open(ANA), open(SAM)];
    await pass(3_000);
    ana.choose('quiz');
    await pass(100);
    sam.sit();
    await pass(100);
    ana.start();
    const second = open(ANA);
    render(<GameArea engine={second} present={2} />);
    await pass(7_000);
    expect(screen.getByText('You are playing in another tab of this browser.')).toBeTruthy();
    await press('Play here');
    await pass(3_000);
    expect(has('Play here')).toBe(false);
    expect(ana.getSnapshot().elsewhere).toBe(true);
  });

  it('explains a failed download, and only reloads when the site can be reached', async () => {
    const reload = vi.spyOn(reloading, 'reloadIfReachable').mockResolvedValue(false);
    vi.spyOn(boards, 'loadBoard').mockRejectedValue(new Error('offline'));
    const ana = open(ANA);
    render(<GameArea engine={ana} present={1} />);
    await press(/^Quick quiz/);
    expect(screen.getByRole('alert').textContent).toContain('The game could not be downloaded.');
    expect(reload).not.toHaveBeenCalled();
    await press('Try again');
    expect(reload).toHaveBeenCalledOnce();
    expect(screen.getByRole('alert').textContent).toContain('Still no connection');
    expect(has('Try again')).toBe(true);
  });

  it('keeps going when a board breaks', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(boards, 'loadBoard').mockResolvedValue(() => {
      throw new Error('broken');
    });
    const [ana, sam] = [open(ANA), open(SAM)];
    render(<GameArea engine={ana} present={2} />);
    await pass(3_000);
    await press(/^Quick quiz/);
    act(() => sam.sit());
    await pass(100);
    await press('Start');
    expect(screen.getByRole('alert').textContent).toContain('Something went wrong in this game.');
    expect(has('Stop')).toBe(true);
  });
});
