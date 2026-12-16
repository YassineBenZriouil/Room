import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Json, PlayerId } from '../../games';
import { acrossLine, dots, downLine, LINES, type DotsState } from '../../games/dots/rules';
import { freeze, mustAccept } from '../../games/testing';
import DotsBoard from './DotsBoard';
import { lineAfterKey, SPOTS } from './lattice';

const names: Record<PlayerId, string> = { a: 'Ana', s: 'Sam', z: 'Zoe', m: 'Sam' };
const start = (count: number): DotsState =>
  freeze({ ...dots.setup(['a', 's', 'z', 'm'].slice(0, count), 'seed'), turn: 0 });
const draw = (state: DotsState, line: number) =>
  mustAccept(dots.applyMove(state, { line }, state.players[state.turn]!));
const leave = (state: DotsState, player: PlayerId) => mustAccept(dots.applyEvent(state, { type: 'leave', player }));
const everyLine = Array.from({ length: LINES }, (_, line) => line);

/** Stands in for the host: applies what the board sends, and lets the test play for others. */
function open(first: DotsState, me: PlayerId | null = 'a') {
  const sent = vi.fn<(action: Json) => void>();
  let show: (state: DotsState) => void = () => {};
  let state = first;
  function Host() {
    const [current, setCurrent] = useState(first);
    show = setCurrent;
    return (
      <DotsBoard
        state={current}
        me={me}
        nameOf={(player) => names[player]!}
        result={dots.result(current)}
        endsAt={null}
        memory={null}
        act={(action) => {
          sent(action);
          state = mustAccept(dots.applyMove(current, action, me!));
          setCurrent(state);
        }}
      />
    );
  }
  const { container } = render(<Host />);
  const update = (next: DotsState) => act(() => show((state = next)));
  return { sent, container, update, reply: (line: number) => update(draw(state, line)) };
}

const line = (place: string) => screen.getByRole('button', { name: new RegExp(`^${place}\\.`) });
const status = () => screen.getByRole('status').textContent;
const rows = () => within(screen.getByRole('list')).getAllByRole('listitem').map((row) => row.textContent);

describe('Dots and Boxes board', () => {
  it('plays by click, and shows the latest line and whose turn it is', async () => {
    const { sent, reply, container } = open(start(2));
    expect(status()).toBe('Your turn Choose a line between two dots.');
    await userEvent.click(line('Down, row 2, column 6'));
    expect(sent).toHaveBeenCalledExactlyOnceWith({ line: downLine(1, 5) });
    expect(status()).toBe('Sam to play You drew a line. The line is down, row 2, column 6.');
    reply(acrossLine(5, 4));
    expect(status()).toBe('Your turn Sam drew a line. The line is across, row 6, column 5.');
    expect(container.querySelectorAll('[data-latest="true"]')).toHaveLength(1);
    expect(line('Across, row 6, column 5').getAttribute('aria-label')).toBe(
      'Across, row 6, column 5. Drawn by Sam. Box above: 1 side drawn.',
    );
  });

  it('plays from the keyboard with one tab stop', async () => {
    const user = userEvent.setup();
    const { sent } = open(start(2));
    await user.tab();
    expect(document.activeElement).toBe(line('Across, row 1, column 1'));
    await user.keyboard('{ArrowRight}{ArrowDown}');
    expect(document.activeElement).toBe(line('Down, row 1, column 2'));
    await user.keyboard('{End} ');
    expect(sent).toHaveBeenCalledExactlyOnceWith({ line: downLine(0, 5) });
    expect(document.activeElement).toBe(line('Down, row 1, column 6'));
    await user.tab();
    expect(document.activeElement).toBe(document.body);
  });

  it('reaches every line with the arrow keys, and stops at the edges', () => {
    const reached = new Set([SPOTS[0]!.line]);
    for (const from of reached) {
      for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) reached.add(lineAfterKey(from, key)!);
    }
    expect([...reached].sort((a, b) => a - b)).toEqual(everyLine);
    expect(lineAfterKey(0, 'ArrowUp')).toBe(0);
    expect(lineAfterKey(0, 'ArrowLeft')).toBe(0);
    expect(lineAfterKey(0, 'Enter')).toBeNull();
  });

  it('stays in one column of boxes when moving up and down', () => {
    const press = (from: number, ...keys: string[]) => keys.reduce((at, key) => lineAfterKey(at, key)!, from);
    expect(press(acrossLine(0, 2), 'ArrowDown', 'ArrowUp')).toBe(acrossLine(0, 2));
    expect(press(acrossLine(0, 2), ...Array<string>(10).fill('ArrowDown'))).toBe(acrossLine(5, 2));
  });

  it('gives a closed box its owner, the score and another turn', async () => {
    const ready = [acrossLine(0, 0), acrossLine(1, 0), downLine(0, 0), acrossLine(5, 0)].reduce(draw, start(2));
    const { container } = open(ready);
    await userEvent.click(line('Down, row 1, column 2'));
    expect(status()).toContain('Your turn You closed a box.');
    expect(rows()).toEqual(['AnaYou · To play1', 'Sam0']);
    expect(container.querySelectorAll('.dots-picture .dots-fill')).toHaveLength(1);
    expect(line('Down, row 1, column 2').getAttribute('aria-label')).toContain('Box on the left: You.');
  });

  it('explains a drawn line and a wrong turn without sending a move', async () => {
    const { sent } = open([0, 1].reduce(draw, start(2)));
    expect(line('Across, row 1, column 1').getAttribute('aria-disabled')).toBe('true');
    await userEvent.click(line('Across, row 1, column 1'));
    expect(status()).toBe('Your turn That line is already drawn. Choose another.');
    await userEvent.click(line('Across, row 1, column 3'));
    await userEvent.click(line('Across, row 1, column 4'));
    expect(sent).toHaveBeenCalledOnce();
    expect(status()).toBe('Sam to play Wait for Sam.');
  });

  it('lets someone watch but not play, with a different pattern for each player', async () => {
    const { sent } = open(start(4), null);
    expect(screen.getByText('Watching')).toBeTruthy();
    expect(screen.getAllByRole('img').map((mark) => mark.getAttribute('aria-label'))).toEqual([
      'Solid squares', 'Frames', 'Stripes', 'Spots',
    ]);
    await userEvent.click(line('Across, row 1, column 1'));
    expect(sent).not.toHaveBeenCalled();
  });

  it('shows the winner and a tie', () => {
    const { update } = open(everyLine.slice(0, -1).reduce(draw, start(2)));
    const done = everyLine.reduce(draw, start(2));
    update(done);
    const winner = done.scores[0]! > done.scores[1]! ? 'You' : 'Sam';
    expect(status()).toContain(`${winner} won`);
    for (const button of screen.getAllByRole('button')) expect(button.getAttribute('aria-disabled')).toBe('true');
    update(freeze({ ...start(3), lines: everyLine.map(() => 0), scores: [10, 5, 10] }));
    expect(status()).toBe('You and Zoe tied Every box is closed.');
    expect(rows()).toEqual(['AnaYou · Tied10', 'Sam5', 'ZoeTied10']);
  });

  it('carries on when one of three leaves, and ends when nobody is left to play', () => {
    const { update } = open(start(3));
    const two = leave(start(3), 's');
    update(two);
    expect(status()).toBe('Your turn Sam left the game.');
    expect(rows()[1]).toBe('SamLeft0');
    update(draw(two, 0));
    expect(status()).toContain('Zoe to play You drew a line.');
    update(leave(draw(two, 0), 'z'));
    expect(status()).toBe('You won Sam and Zoe left the game.');
  });

  it('keeps the latest line when the same state arrives again, and forgets it in a new game', () => {
    const { update, reply, container } = open(start(2));
    reply(7);
    update(structuredClone(draw(start(2), 7)));
    expect(container.querySelectorAll('[data-latest="true"]')).toHaveLength(1);
    update(start(2));
    expect(container.querySelectorAll('[data-latest="true"]')).toHaveLength(0);
  });
});
