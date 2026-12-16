// Runs axe on every screen and board. jsdom has no layout, so contrast and size are checked in a real
// browser instead.
import { act, render } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import App from './App';
import { createController, type Controller } from './app/controller';
import GameArea from './components/GameArea';
import { GAMES } from './games';
import { createFakeSession, type FakeSession } from './net/fakeSession';
import { loadBoard } from './boards';
import { loadRules, World } from './table/testWorld';

const CODE = 'AAAAAAAAAAAAAAAAAAAAAA';
const problems = async () => {
  vi.useRealTimers();
  const { violations } = await axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
    rules: { 'color-contrast': { enabled: false } },
  });
  return violations.map(({ id, nodes }) => `${id}: ${nodes.map(({ html }) => html).join(' ')}`);
};

let controller: Controller | null = null;
let session: FakeSession | null = null;
const open = (hash: string, inside = false) => {
  if (inside) {
    localStorage.setItem('room.name', 'Ana');
    sessionStorage.setItem('room.inside', CODE);
  }
  history.replaceState(null, '', `/${hash}`);
  controller = createController((options) => (session = createFakeSession(options)));
  render(<App controller={controller} />);
};
afterEach(() => {
  controller?.dispose();
  controller = null;
  vi.useRealTimers();
});

describe('screens', () => {
  it.each(['', '#damaged', `#${CODE}`, '#privacy'])('has no problems at "%s"', async (hash) => {
    open(hash);
    expect(await problems()).toEqual([]);
  });

  it('has none in a room where everything goes wrong', async () => {
    open(`#${CODE}`, true);
    const sam = { id: 'a', name: 'Sam', connection: 'connected', mic: 'on', quality: 'weak' } as const;
    act(() =>
      session?.update({
        status: 'connected',
        others: [sam, { ...sam, id: 'b', name: null, connection: 'reconnecting', mic: null }],
        gaps: [{ you: true, names: ['Sam'] }],
        someoneBlocked: true,
        openInAnotherTab: true,
      }),
    );
    expect(await problems()).toEqual([]);
    act(() => session?.update({ status: 'unavailable', reason: 'relays', others: [] }));
    expect(await problems()).toEqual([]);
    act(() => session?.update({ status: 'full', reason: null }));
    expect(await problems()).toEqual([]);
  });
});

describe('games', () => {
  beforeAll(loadRules);

  it.each(GAMES.map(({ id }) => id))('has no problems in %s, from the lobby to the result', async (game) => {
    await loadBoard(game);
    for (const stage of ['idle', 'seating', 'playing', 'middle', 'over']) {
      vi.useFakeTimers();
      const world = new World(stage);
      const [ana, sam] = [world.join('ana'), world.join('sam')];
      await world.pass(3_000);
      if (stage === 'seating') {
        ana.table.choose(game);
        await world.pass(500);
      } else if (stage !== 'idle') await world.begin(game, [ana, sam]);
      if (stage === 'middle') for (let i = 0; i < 4; i++) { world.pages.forEach((page) => world.playOnce(page)); await world.pass(400); }
      if (stage === 'over') await world.finish();
      const view = render(<main><h1>Room</h1><GameArea engine={ana.table} present={2} /></main>);
      await act(() => world.pass(100));
      expect(await problems(), stage).toEqual([]);
      view.unmount();
      world.network.stop();
      ana.table.dispose();
      sam.table.dispose();
    }
  });
});
