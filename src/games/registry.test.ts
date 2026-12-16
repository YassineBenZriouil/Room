import { expect, it } from 'vitest';
import { fitsPlayers, GAMES, isGameId, loadGame } from './index';

const sources = import.meta.glob<string>('./**/*.ts', { query: '?raw', import: 'default', eager: true });
const rules = Object.entries(sources).filter(([path]) => !/\.test\.ts$|\/testing\.ts$/.test(path));

it('lists each game with the same details as its rules', async () => {
  for (const { id, name, minPlayers, maxPlayers } of GAMES) {
    expect(await loadGame(id)).toMatchObject({ id, name, minPlayers, maxPlayers });
  }
});

it('knows which games fit', () => {
  expect(GAMES.filter((game) => fitsPlayers(game, 2))).toHaveLength(4);
  expect(GAMES.filter((game) => fitsPlayers(game, 4)).map((game) => game.id)).toEqual(['dots', 'draw', 'quiz']);
  expect(GAMES.filter((game) => fitsPlayers(game, 1))).toHaveLength(0);
});

it('refuses unknown game IDs', () => {
  expect(isGameId('quiz')).toBe(true);
  for (const id of ['', 'chess', '__proto__', 'constructor', null, 1, ['quiz']]) expect(isGameId(id)).toBe(false);
});

it('loads no game until it is chosen', () => {
  expect(sources['./index.ts']).not.toMatch(/from '\.\/(connect4|dots|draw|quiz)/);
});

it('keeps the rules free of clocks, chance, the browser and the rest of the app', () => {
  expect(rules.length).toBeGreaterThan(10);
  for (const [path, text] of rules) {
    const source = text.replace(/\/\*.*?\*\/|^\s*\/\/[^\n]*/gms, '');
    expect(source, path).not.toMatch(/Date\.|new Date|performance\.|Math\.random|setTimeout|setInterval|crypto\.(get|random)|localStorage|window\.|document\./);
    const up = path.split('/').length - 2;
    for (const [, target] of source.matchAll(/(?:from |import\()'([^']+)'/g)) {
      expect(target, path).toMatch(/^\.\.?\//);
      expect(target!.split('/').filter((part) => part === '..').length, path).toBeLessThanOrEqual(up);
    }
  }
});
