import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Json, PlayerId } from '../../games';
import { connect4, type Connect4State } from '../../games/connect4/rules';
import { freeze, mustAccept } from '../../games/testing';
import Connect4Board from './Connect4Board';

const names: Record<PlayerId, string> = { a: 'Ana', s: 'Sam' };
const start: Connect4State = freeze({ ...connect4.setup(['a', 's'], 'seed'), turn: 0 });
const drop = (state: Connect4State, column: number) =>
  mustAccept(connect4.applyMove(state, { column }, state.players[state.turn]!));
const after = (...columns: number[]) => columns.reduce(drop, start);

/** Stands in for the host: applies what the board sends, and lets the test play for others. */
function open(first: Connect4State, me: PlayerId | null = 'a') {
  const sent = vi.fn<(action: Json) => void>();
  let show: (state: Connect4State) => void = () => {};
  let state = first;
  function Host() {
    const [current, setCurrent] = useState(first);
    show = setCurrent;
    return (
      <Connect4Board
        state={current}
        me={me}
        nameOf={(player) => names[player]!}
        result={connect4.result(current)}
        endsAt={null}
        memory={null}
        act={(action) => {
          sent(action);
          state = mustAccept(connect4.applyMove(current, action, me!));
          setCurrent(state);
        }}
      />
    );
  }
  const { container } = render(<Host />);
  const update = (next: Connect4State) => act(() => show((state = next)));
  return { sent, container, update, reply: (column: number) => update(drop(state, column)) };
}

const column = (number: number) => screen.getByRole('button', { name: new RegExp(`^Column ${number},`) });
const status = () => screen.getByRole('status').textContent;
const marked = (container: HTMLElement) => container.querySelectorAll('.c4-latest').length;

describe('Connect 4 board', () => {
  it('plays by click, and shows the latest disc and whose turn it is', async () => {
    const user = userEvent.setup();
    const { sent, reply, container } = open(start);
    expect(status()).toBe('Your turn Choose a column.');
    expect(marked(container)).toBe(0);
    await user.click(column(3));
    expect(sent).toHaveBeenCalledExactlyOnceWith({ column: 2 });
    expect(status()).toBe('Sam to play You played column 3.');
    reply(2);
    expect(status()).toBe('Your turn Sam played column 3.');
    expect(marked(container)).toBe(1);
    expect(column(3).getAttribute('aria-label')).toBe('Column 3, 2 of 6 filled. From the bottom: You; Sam.');
  });

  it('plays from the keyboard with one tab stop', async () => {
    const user = userEvent.setup();
    const { sent } = open(start);
    await user.tab();
    expect(document.activeElement).toBe(column(4));
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(document.activeElement).toBe(column(6));
    await user.keyboard('{End}{ArrowRight}');
    expect(document.activeElement).toBe(column(7));
    await user.keyboard('{Home}{Enter}');
    expect(sent).toHaveBeenCalledExactlyOnceWith({ column: 0 });
    expect(document.activeElement).toBe(column(1));
    await user.tab();
    expect(document.activeElement).toBe(document.body);
  });

  it('explains a full column and a wrong turn without sending a move', async () => {
    const user = userEvent.setup();
    const { sent, reply } = open(after(0, 0, 0, 0, 0, 0));
    expect(column(1).getAttribute('aria-disabled')).toBe('true');
    expect(column(2).getAttribute('aria-disabled')).toBe('false');
    await user.click(column(1));
    expect(status()).toBe('Your turn Column 1 is full. Choose another.');
    await user.click(column(2));
    await user.click(column(2));
    expect(sent).toHaveBeenCalledOnce();
    expect(status()).toBe('Sam to play Wait for Sam.');
    reply(3);
    expect(status()).toBe('Your turn Sam played column 4.');
  });

  it('lets someone watch but not play', async () => {
    const { sent } = open(after(3), null);
    expect(screen.getByText('Watching')).toBeTruthy();
    expect(status()).toBe('Sam to play ');
    for (const button of screen.getAllByRole('button')) expect(button.getAttribute('aria-disabled')).toBe('true');
    await userEvent.click(column(1));
    expect(sent).not.toHaveBeenCalled();
  });

  it('marks the winning line by shape and ends the game', async () => {
    const { sent, container } = open(after(0, 6, 1, 6, 2, 6));
    await userEvent.click(column(4));
    expect(status()).toBe('You won Column 4 connected four.');
    const won = [...container.querySelectorAll('[data-won="true"] > .c4-solid')];
    expect(won.map((disc) => disc.getAttribute('rx'))).toEqual(['3', '3', '3', '3']);
    expect(column(4).getAttribute('aria-label')).toContain('You, winning');
    expect(within(screen.getByRole('list')).getByText('You · Winner')).toBeTruthy();
    await userEvent.click(column(5));
    expect(sent).toHaveBeenCalledOnce();
  });

  it('shows a draw', () => {
    const full = after(
      ...[0, 1, 0, 1, 0, 1, 1, 0, 1, 0, 1, 0, 2, 3, 2, 3, 2, 3, 3, 2, 3, 2, 3, 2, 4, 5, 4, 5, 4, 5, 5, 4, 5, 4, 5, 4, 6, 6, 6, 6, 6, 6],
    );
    open(full);
    expect(status()).toBe('Draw The board is full.');
  });

  it('says who left', () => {
    const { update } = open(after(3, 3));
    update(mustAccept(connect4.applyEvent(after(3, 3), { type: 'leave', player: 's' })));
    expect(status()).toBe('You won Sam left the game.');
    expect(screen.getByText('Left')).toBeTruthy();
  });

  it('keeps the latest disc when the same state arrives again, and forgets it in a new game', () => {
    const { update, reply, container } = open(start);
    reply(3);
    update(structuredClone(after(3)));
    expect(marked(container)).toBe(1);
    expect(status()).toBe('Sam to play You played column 4.');
    update(start);
    expect(marked(container)).toBe(0);
    expect(status()).toBe('Your turn Choose a column.');
  });
});
