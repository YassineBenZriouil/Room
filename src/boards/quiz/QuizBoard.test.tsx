import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { PlayerId } from '../../games';
import { currentQuestion, quiz } from '../../games/quiz/rules';
import { QUESTIONS } from '../../games/quiz/questions';
import type { QuizState } from '../../games/quiz/state';
import { PEOPLE, Table } from '../../games/testing';
import QuizBoard from './index';

const [ana, sam, zoe] = PEOPLE as [string, string, string];
const nameOf = (player: PlayerId) => player.replace(/0+$/, '');
const start = () => new Table<QuizState>(quiz, [ana, sam, zoe]);

/** One browser, whose actions go through the real rules. */
function Seat({ table, me }: { table: Table<QuizState>; me: PlayerId | null }) {
  const [, update] = useState(0);
  return (
    <>
      <input aria-label="Elsewhere" />
      <QuizBoard
        state={table.state}
        me={me}
        nameOf={nameOf}
        result={quiz.result(table.state)}
        endsAt={null}
        memory={me === null ? null : (table.memories.get(me) ?? null)}
        act={(action) => {
          table.act(me!, action);
          update((n) => n + 1);
        }}
      />
    </>
  );
}

const option = (place: number) =>
  within(screen.getByRole('list', { name: /\?$/ })).getAllByRole('listitem')[place]!;
const button = (place: number) => within(option(place)).getByRole('button');
const rightPlace = (state: QuizState) => state.orders[state.turn]!.indexOf(0);

describe('quick quiz', () => {
  it('seals the first answer clicked and says who has answered', async () => {
    const table = start();
    table.act(sam, { type: 'answer', choice: 0 });
    render(<Seat table={table} me={ana} />);
    expect(screen.getAllByText('Answered')).toHaveLength(1);
    await userEvent.click(button(2));
    expect(table.memories.get(ana)).toEqual({ turn: 0, choice: 2 });
    expect(within(option(2)).getByText('Your answer')).toBeTruthy();
    expect(screen.getByText('Your answer is sealed. Waiting for 1 person.')).toBeTruthy();
    expect(screen.getAllByText('Answered')).toHaveLength(2);
    await userEvent.click(button(1));
    await userEvent.keyboard('1');
    expect(table.memories.get(ana)).toEqual({ turn: 0, choice: 2 });
    expect(button(1).getAttribute('aria-disabled')).toBe('true');
  });

  it('answers with keys 1 to 4, but only with the focus inside the board', async () => {
    const table = start();
    render(<Seat table={table} me={ana} />);
    await userEvent.type(screen.getByRole('textbox'), '3');
    await userEvent.keyboard('{Control>}3{/Control}5');
    expect(table.memories.get(ana)).toBeNull();
    await userEvent.click(document.body);
    await userEvent.keyboard('3');
    expect(table.memories.get(ana)).toBeNull();
    button(0).focus();
    await userEvent.keyboard('{Control>}3{/Control}5');
    expect(table.memories.get(ana)).toBeNull();
    await userEvent.keyboard('3');
    expect(table.memories.get(ana)).toEqual({ turn: 0, choice: 2 });
  });

  it('moves with the arrows without answering, and answers with Enter', async () => {
    const table = start();
    render(<Seat table={table} me={ana} />);
    button(0).focus();
    await userEvent.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(button(3));
    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    expect(document.activeElement).toBe(button(1));
    expect(table.memories.get(ana)).toBeNull();
    await userEvent.keyboard('{Enter}');
    expect(table.memories.get(ana)).toEqual({ turn: 0, choice: 1 });
    expect(document.activeElement).toBe(button(1));
  });

  it('marks the right answer and everyone’s choice in words', () => {
    const table = start();
    const right = rightPlace(table.state);
    const wrong = (right + 1) % 4;
    table.act(ana, { type: 'answer', choice: wrong });
    table.act(sam, { type: 'answer', choice: right });
    const { container, unmount } = render(<Seat table={table} me={ana} />);
    expect(container.textContent).not.toContain('Right answer');
    expect(container.textContent).not.toContain('Chosen by');
    unmount();

    table.timeUp();
    expect(table.state.phase).toBe('show');
    render(<Seat table={table} me={ana} />);
    expect(option(right).textContent).toContain('Right answer');
    expect(option(right).textContent).toContain('Chosen by Sam');
    expect(option(wrong).textContent).toContain('Chosen by You');
    expect(option(wrong).textContent).toContain('Wrong');
    const { options } = currentQuestion(table.state);
    expect(screen.getByText(`You chose ${options[wrong]}. The answer is ${options[right]}.`)).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Scores' }).textContent).toContain('No answer');
  });

  it('never marks the right answer early for a watcher, who cannot answer', async () => {
    const table = start();
    const { container } = render(<Seat table={table} me={null} />);
    expect(screen.queryByRole('button')).toBeNull();
    await userEvent.keyboard('1');
    expect(screen.getByText('You are watching.')).toBeTruthy();
    expect(container.querySelector('[data-right=true]')).toBeNull();
    expect(QUESTIONS.some(({ text }) => text === screen.getByRole('heading').textContent)).toBe(true);
  });

  it('does not wait for someone who left', () => {
    const table = start();
    table.act(ana, { type: 'answer', choice: 0 });
    table.leave(zoe);
    render(<Seat table={table} me={ana} />);
    expect(screen.getByText('Left the game')).toBeTruthy();
    expect(screen.getByText(/Waiting for 1 person/)).toBeTruthy();
  });

  it('shows winners, ties, no winner and an early end', () => {
    const finish = (change: Partial<QuizState>, me: PlayerId | null) => {
      const table = start();
      table.state = { ...table.state, phase: 'over', ...change };
      const playing = table.state;
      table.state = { ...playing, phase: 'answer', left: [false, false, false] };
      const { rerender, unmount } = render(<Seat table={table} me={me} />);
      const status = screen.getByRole('heading', { level: 2 }).parentElement!;
      table.state = playing;
      rerender(<Seat table={table} me={me} />);
      expect(status.getAttribute('role')).toBe('status');
      expect(status.contains(screen.getByRole('heading', { level: 2 }))).toBe(true);
      const text = screen.getByRole('heading', { level: 2 }).textContent;
      unmount();
      return text;
    };
    expect(finish({ scores: [5, 2, 1] }, ana)).toBe('You win');
    expect(finish({ scores: [5, 2, 1] }, null)).toBe('Ana wins');
    expect(finish({ scores: [5, 5, 1] }, sam)).toBe('Ana and you tie');
    expect(finish({ scores: [4, 4, 4] }, null)).toBe('Ana, Sam and Zoe tie');
    expect(finish({ scores: [0, 0, 0] }, ana)).toBe('Nobody scored');
    expect(finish({ scores: [1, 5, 0], left: [false, true, true] }, ana)).toBe('The game ended early');
  });
});
