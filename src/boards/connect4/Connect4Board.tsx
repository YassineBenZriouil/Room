// Connect 4. Each column is one button that holds its own stack, so the whole column is the
// touch target, the hover area and what a screen reader reads.
import { useRef, useState, type KeyboardEvent } from 'react';
import { COLUMNS, landingCell, ROWS, type Connect4Move, type Connect4State } from '../../games/connect4/rules';
import { seatOf } from '../../games/seats';
import type { GameResult } from '../../games';
import type { BoardProps } from '../types';
import './connect4.css';

// Drawing units. The column scales to the width it gets.
const CELL = 44;
const HEAD = 16;
const MIDDLE = CELL / 2;

type Seen = {
  readonly state: Connect4State;
  /** The cells filled since the state before. Empty when that is not known, such as after a refresh. */
  readonly latest: readonly number[];
};

/** The state does not say which disc came last, so it is worked out from the one before. */
function see(before: Seen, state: Connect4State): Seen {
  const sameGame =
    before.state.players.join() === state.players.join() &&
    before.state.board.every((seat, cell) => seat === null || seat === state.board[cell]);
  if (!sameGame) return { state, latest: [] };
  const added = state.board.flatMap((seat, cell) => (seat !== null && before.state.board[cell] === null ? [cell] : []));
  return { state, latest: added.length > 0 ? added : before.latest };
}

function Disc({ seat, x, y, won = false }: { seat: number; x: number; y: number; won?: boolean }) {
  // A solid disc and a ring with the same outer edge. Winning discs turn into squares.
  const half = seat === 0 ? 16 : 13.5;
  return (
    <rect
      className={seat === 0 ? 'c4-solid' : 'c4-ring'}
      x={x - half}
      y={y - half}
      width={half * 2}
      height={half * 2}
      rx={won ? 3 : half}
    />
  );
}

export default function Connect4Board({ state, me, nameOf, result, act }: BoardProps<Connect4State>) {
  const [seen, setSeen] = useState<Seen>({ state, latest: [] });
  const [refused, setRefused] = useState<{ state: Connect4State; text: string } | null>(null);
  const [current, setCurrent] = useState(Math.floor(COLUMNS / 2));
  const columns = useRef<(HTMLButtonElement | null)[]>([]);
  if (seen.state !== state) setSeen(see(seen, state));

  const mySeat = me === null ? -1 : seatOf(state, me);
  const myTurn = result === null && mySeat === state.turn;
  const person = (seat: number) => (state.players[seat] === me ? 'You' : nameOf(state.players[seat] ?? ''));
  const { latest } = seen;

  const detail = (): string => {
    if (refused?.state === state) return refused.text;
    if (result?.reason === 'left') {
      const gone = state.left.flatMap((left, seat) => (left ? [person(seat)] : []));
      return `${gone.join(' and ')} left the game.`;
    }
    const last = latest.length === 1 ? latest[0]! : null;
    const column = last === null ? null : (last % COLUMNS) + 1;
    if (state.line) return column === null ? 'Four connected.' : `Column ${column} connected four.`;
    if (result) return column === null ? 'The board is full.' : `Column ${column} filled the board.`;
    if (last !== null) return `${person(state.board[last]!)} played column ${column}.`;
    if (latest.length > 1) return `${latest.length} new discs.`;
    return myTurn ? 'Choose a column.' : state.board.some((seat) => seat !== null) ? '' : 'No discs yet.';
  };

  const play = (column: number) => {
    setCurrent(column);
    if (result || mySeat < 0) return;
    if (!myTurn) {
      setRefused({ state, text: `Wait for ${person(state.turn)}.` });
    } else if (landingCell(state, column) === null) {
      setRefused({ state, text: `Column ${column + 1} is full. Choose another.` });
    } else {
      setRefused(null);
      act({ column } satisfies Connect4Move);
    }
  };

  const onKeyDown = (event: KeyboardEvent, column: number) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const next = { ArrowLeft: column - 1, ArrowRight: column + 1, Home: 0, End: COLUMNS - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    columns.current[Math.min(COLUMNS - 1, Math.max(0, next))]?.focus();
  };

  return (
    <section className="c4" aria-label="Connect 4">
      <div className="c4-top">
        <p className="c4-status" role="status">
          {result || myTurn ? (
            <strong>{result ? endingOf(result, me, nameOf) : 'Your turn'}</strong>
          ) : (
            <strong className="c4-waiting">
              <span className="c4-who">{nameOf(state.players[state.turn]!)}</span> to play
            </strong>
          )}{' '}
          <span className="c4-detail">{detail()}</span>
        </p>
        {mySeat < 0 && <span className="c4-badge">Watching</span>}
      </div>

      <ul className="c4-players" aria-label="Players">
        {state.players.map((player, seat) => {
          const plays = result === null && state.turn === seat;
          const role = state.left[seat] ? 'Left' : result?.winners.includes(player) ? 'Winner' : plays ? 'To play' : '';
          return (
            <li key={player} data-turn={plays} data-left={state.left[seat]}>
              <svg className="c4-mark" viewBox="4 4 36 36" role="img" aria-label={seat === 0 ? 'Solid discs' : 'Ring discs'}>
                <Disc seat={seat} x={MIDDLE} y={MIDDLE} />
              </svg>
              <span className="c4-person">
                <span className="c4-name" dir="auto">
                  {nameOf(player)}
                </span>
                <span className="c4-role">{[player === me && 'You', role].filter(Boolean).join(' · ')}</span>
              </span>
            </li>
          );
        })}
      </ul>

      <div className="c4-board" role="group" aria-label="Board. Left and right arrows choose a column." data-over={result !== null}>
        {Array.from({ length: COLUMNS }, (_, column) => {
          const landing = landingCell(state, column);
          const open = myTurn && landing !== null;
          const cells = Array.from({ length: ROWS }, (_, row) => row * COLUMNS + column);
          const stack = cells.filter((cell) => state.board[cell] !== null).reverse();
          const discs = stack.map((cell) => person(state.board[cell]!) + (state.line?.includes(cell) ? ', winning' : ''));
          const filled = stack.length === 0 ? 'empty' : stack.length === ROWS ? 'full' : `${stack.length} of ${ROWS} filled`;
          return (
            <button
              key={column}
              ref={(element) => {
                columns.current[column] = element;
              }}
              type="button"
              className="c4-column"
              aria-label={`Column ${column + 1}, ${filled}.${discs.length > 0 ? ` From the bottom: ${discs.join('; ')}.` : ''}`}
              aria-disabled={!open}
              tabIndex={column === current ? 0 : -1}
              onFocus={() => setCurrent(column)}
              onClick={() => play(column)}
              onKeyDown={(event) => onKeyDown(event, column)}
            >
              <svg viewBox={`0 0 ${CELL} ${HEAD + ROWS * CELL}`} aria-hidden="true">
                {myTurn && (
                  <path
                    className="c4-pointer"
                    d={open ? `M${MIDDLE - 5} 5l5 5 5-5` : `M${MIDDLE - 5} 7.5h10`}
                  />
                )}
                {cells.map((cell, row) => {
                  const y = HEAD + row * CELL + MIDDLE;
                  const seat = state.board[cell] ?? null;
                  const won = state.line?.includes(cell) ?? false;
                  return (
                    <g key={cell} data-won={won}>
                      <circle className="c4-hole" cx={MIDDLE} cy={y} r={17} />
                      {seat !== null && <Disc seat={seat} x={MIDDLE} y={y} won={won} />}
                      {seat === null && open && cell === landing && (
                        <g className="c4-preview">
                          <Disc seat={mySeat} x={MIDDLE} y={y} />
                        </g>
                      )}
                      {latest.includes(cell) && (
                        <rect className="c4-latest" x={MIDDLE - 20} y={y - 20} width={40} height={40} rx={won ? 7 : 20} />
                      )}
                    </g>
                  );
                })}
              </svg>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function endingOf({ winners }: GameResult, me: string | null, nameOf: (player: string) => string): string {
  const winner = winners[0];
  if (winner === undefined) return 'Draw';
  return winner === me ? 'You won' : `${nameOf(winner)} won`;
}
