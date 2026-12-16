import { act as settle, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { draw } from '../../games/draw/rules';
import { readDrawMemory } from '../../games/draw/secrets';
import { drawerSeat, type DrawState } from '../../games/draw/state';
import { applyStroke, emptyDrawing, unpackPoints, type Drawing, type StrokeMessage } from '../../games/draw/strokes';
import { PEOPLE, Table } from '../../games/testing';
import type { Json, PlayerId } from '../../games';
import DrawBoard from './index';

// jsdom has no canvas and no layout.
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 300));
});

const nameOf = (player: PlayerId) => player.replace(/0+$/, '');

function start(count = 3) {
  const table = new Table<DrawState>(draw, PEOPLE.slice(0, count));
  const drawer = table.players[drawerSeat(table.state)]!;
  const guessers = table.players.filter((player) => player !== drawer);
  const choose = () => {
    table.act(drawer, { type: 'choose', index: 0 });
    return readDrawMemory(table.state, table.memories.get(drawer))!.word!;
  };
  return { table, drawer, guessers, choose };
}

/** One browser: its actions go through the real rules, and its strokes into its own drawing. */
function Seat({ table, me, sent }: { table: Table<DrawState>; me: PlayerId | null; sent?: StrokeMessage[] }) {
  const latest = useRef<Drawing>(emptyDrawing(0));
  const [drawing, setDrawing] = useState<Drawing>(emptyDrawing(0));
  const [, update] = useState(0);
  return (
    <DrawBoard
      state={table.state}
      me={me}
      nameOf={nameOf}
      result={draw.result(table.state)}
      endsAt={null}
      memory={me === null ? null : (table.memories.get(me) ?? null)}
      act={(action: Json) => {
        table.act(me!, action);
        update((n) => n + 1);
      }}
      drawing={drawing}
      onStroke={(message) => {
        sent?.push(message);
        const outcome = applyStroke(table.state, latest.current, message, me!);
        if (!outcome.ok) throw new Error(outcome.reason);
        latest.current = outcome.drawing;
        setDrawing(outcome.drawing);
      }}
    />
  );
}

const title = () => screen.getByRole('heading', { level: 2 }).textContent;
const paper = () => screen.getByRole('img');
const pointer = (type: 'Down' | 'Move' | 'Up', x: number, y: number) => {
  const event = new MouseEvent(`pointer${type.toLowerCase()}`, {
    bubbles: true,
    clientX: x,
    clientY: y,
    button: type === 'Move' ? -1 : 0,
    buttons: type === 'Up' ? 0 : 1,
  });
  fireEvent(paper(), Object.assign(event, { pointerId: 1 }));
};
const line = (...points: [number, number][]) => {
  points.forEach(([x, y], i) => pointer(i === 0 ? 'Down' : 'Move', x, y));
  pointer('Up', ...points.at(-1)!);
};

describe('draw and guess', () => {
  it('offers the drawer three words and moves the focus when one is chosen', async () => {
    const { table, drawer } = start();
    render(<Seat table={table} me={drawer} />);
    const words = within(screen.getByRole('group', { name: 'Words to choose from' })).getAllByRole('button');
    expect(words).toHaveLength(3);
    const { choices } = readDrawMemory(table.state, table.memories.get(drawer))!;
    await userEvent.click(words[1]!);
    expect(table.state.phase).toBe('draw');
    expect(title()).toBe('Draw this word');
    expect(screen.getByText(`Your word is ${choices[1]}.`)).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2 }));
  });

  it('sends strokes while drawing, and all of one stroke has one ID', () => {
    vi.useFakeTimers();
    try {
      const { table, drawer, choose } = start();
      choose();
      const sent: StrokeMessage[] = [];
      render(<Seat table={table} me={drawer} sent={sent} />);
      pointer('Down', 40, 30);
      pointer('Move', 80, 60);
      expect(sent).toHaveLength(0);
      settle(() => vi.advanceTimersByTime(60));
      expect(sent).toHaveLength(1);
      // The parent has the first part now. The rest must still follow.
      pointer('Move', 200, 150);
      pointer('Up', 200, 150);
      expect(sent).toHaveLength(2);
      const parts = sent.map((message) => (message.type === 'points' ? message : null)!);
      expect(parts[0]!.id).toBe(parts[1]!.id);
      const points = unpackPoints(parts.map((part) => part.points).join(''));
      expect(points.map(({ x, y }) => [x.toFixed(2), y.toFixed(2)])).toEqual([['0.10', '0.10'], ['0.20', '0.20'], ['0.50', '0.50']]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ends a line at the edge and starts a new one on the way back', () => {
    const { table, drawer, choose } = start();
    choose();
    const sent: StrokeMessage[] = [];
    render(<Seat table={table} me={drawer} sent={sent} />);
    line([200, 100], [450, 100], [460, 200], [300, 200], [200, 200]);
    expect(new Set(sent.map((message) => message.type === 'points' && message.id)).size).toBe(2);
  });

  it('makes a dot from a tap', () => {
    const { table, drawer, choose } = start();
    choose();
    const sent: StrokeMessage[] = [];
    render(<Seat table={table} me={drawer} sent={sent} />);
    pointer('Down', 100, 100);
    pointer('Up', 100, 100);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.type === 'points' && unpackPoints(sent[0]!.points)).toHaveLength(1);
  });

  it('changes size, erases, undoes and clears', async () => {
    const { table, drawer, choose } = start();
    choose();
    const sent: StrokeMessage[] = [];
    render(<Seat table={table} me={drawer} sent={sent} />);
    const undo = screen.getByRole('button', { name: 'Undo' });
    expect(undo.getAttribute('aria-disabled')).toBe('true');
    await userEvent.click(undo);
    expect(sent).toEqual([]);

    await userEvent.click(screen.getByRole('radio', { name: 'Thick' }));
    line([10, 10], [50, 50]);
    expect(sent.at(-1)).toMatchObject({ type: 'points', size: 2, erase: false });
    await userEvent.click(screen.getByRole('button', { name: 'Eraser' }));
    line([10, 10], [50, 50]);
    expect(sent.at(-1)).toMatchObject({ type: 'points', size: 2, erase: true });
    await userEvent.click(undo);
    expect(sent.at(-1)).toEqual({ type: 'undo', turn: 0 });
    expect(undo.getAttribute('aria-disabled')).toBe('false');
    await userEvent.click(screen.getByRole('button', { name: 'Clear the drawing' }));
    expect(sent.at(-1)).toEqual({ type: 'clear', turn: 0 });
    expect(undo.getAttribute('aria-disabled')).toBe('true');
  });

  it('tells the drawer that drawing needs a pointer, and lets them skip', async () => {
    const { table, drawer, choose } = start();
    choose();
    render(<Seat table={table} me={drawer} />);
    const help = document.getElementById(paper().getAttribute('aria-describedby')!);
    expect(help?.textContent).toContain('Drawing needs a mouse, finger or pen.');
    await userEvent.click(screen.getByRole('button', { name: 'Skip this turn' }));
    expect(table.state.ending).toBe('skipped');
    expect(title()).toBe('You skipped this turn');
  });

  it('never gives guessers or watchers the word before the turn is over', () => {
    const { table, drawer, guessers, choose } = start();
    const word = choose();
    for (const me of [guessers[0]!, null]) {
      const { container, rerender, unmount } = render(<Seat table={table} me={me} />);
      expect(container.innerHTML).not.toContain(word);
      expect(container.textContent).toContain(`The word has ${word.length} letters.`);
      // Not even if the wrong memory gets here.
      rerender(
        <DrawBoard
          state={table.state}
          me={me}
          nameOf={nameOf}
          result={null}
          endsAt={null}
          memory={table.memories.get(drawer)}
          act={() => {}}
          drawing={emptyDrawing(0)}
          onStroke={() => {}}
        />,
      );
      expect(container.innerHTML).not.toContain(word);
      expect(screen.queryByRole('group', { name: 'Drawing tools' })).toBeNull();
      unmount();
    }
    table.timeUp();
    render(<Seat table={table} me={guessers[0]!} />);
    expect(title()).toBe('Time is up');
    expect(screen.getByText(`The word was ${word}.`)).toBeTruthy();
  });

  it('checks a guess, sends it with Enter and says how it went', async () => {
    const { table, guessers, choose } = start();
    const word = choose();
    render(<Seat table={table} me={guessers[0]!} />);
    const box = screen.getByRole('textbox', { name: 'Your guess' });
    await userEvent.type(box, '{Enter}');
    expect(screen.getByText('Type a guess.')).toBeTruthy();
    expect(box.getAttribute('aria-invalid')).toBe('true');

    await userEvent.type(box, 'qqqqqqqqqqqq{Enter}');
    const guesses = screen.getByRole('log');
    expect(within(guesses).getByText('qqqqqqqqqqqq')).toBeTruthy();
    expect(within(guesses).getByText('Wrong')).toBeTruthy();
    await userEvent.type(box, `${word}s{Enter}`);
    expect(within(guesses).getByText('Close')).toBeTruthy();
    expect(screen.getByText(`“${word}s” is close.`)).toBeTruthy();
    expect(document.activeElement).toBe(box);

    await userEvent.type(box, `${word}{Enter}`);
    expect(title()).toBe('You guessed it');
    expect(within(guesses).getAllByText('Guessed it')).toHaveLength(1);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2 }));
  });

  it('lets people watch', () => {
    const { table, drawer, choose } = start();
    choose();
    render(<Seat table={table} me={null} />);
    expect(title()).toBe(`${nameOf(drawer)} is drawing`);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getAllByText('You are watching.')).not.toHaveLength(0);
  });

  it('says who left, and who draws next', () => {
    const { table, drawer, guessers, choose } = start();
    choose();
    table.leave(drawer);
    render(<Seat table={table} me={guessers[0]!} />);
    expect(title()).toBe(`${nameOf(drawer)} left the game`);
    expect(screen.getByText('Left the game')).toBeTruthy();
    expect(screen.getAllByText(/^Next, /)).not.toHaveLength(0);
  });

  it('shows the final result', () => {
    const { table, drawer, guessers, choose } = start(2);
    const word = choose();
    table.act(guessers[0]!, { type: 'guess', text: word });
    const { rerender, unmount } = render(<Seat table={table} me={guessers[0]!} />);
    const status = screen.getByRole('heading', { level: 2 }).parentElement!;
    expect(title()).toContain('guessed it');
    while (table.state.phase !== 'over') table.timeUp();
    rerender(<Seat table={table} me={guessers[0]!} />);
    expect(title()).toBe('You win');
    // Screen readers only read changes inside a status element that was already there.
    expect(status.getAttribute('role')).toBe('status');
    expect(status.contains(screen.getByRole('heading', { level: 2 }))).toBe(true);
    expect(screen.getByRole('list', { name: 'Final scores' }).textContent).toContain('Winner');
    unmount();
    render(<Seat table={table} me={drawer} />);
    expect(title()).toBe(`${nameOf(guessers[0]!)} wins`);
  });

  it('ends early when only one person is left', () => {
    const { table, drawer, guessers } = start(2);
    table.leave(drawer);
    render(<Seat table={table} me={guessers[0]!} />);
    expect(title()).toBe('The game ended early');
    expect(screen.getByText('Everyone else left, so you win.')).toBeTruthy();
  });

  it('shows the time left as text', () => {
    const { table, guessers, choose } = start();
    choose();
    render(
      <DrawBoard
        state={table.state}
        me={guessers[0]!}
        nameOf={nameOf}
        result={null}
        endsAt={Date.now() + 9_900}
        memory={null}
        act={() => {}}
        drawing={emptyDrawing(0)}
        onStroke={() => {}}
      />,
    );
    expect(screen.getByRole('timer').textContent).toContain('0:10');
    expect(screen.getByText('10 seconds left', { selector: '[role=status]' })).toBeTruthy();
  });
});
