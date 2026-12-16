// Dots and Boxes. Every line is a button whose touch area is a diamond reaching halfway into the
// boxes beside it, so the areas cover the board without overlapping and a tap picks the nearest line.
import { useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { BOXES, SIZE, type DotsMove, type DotsState } from '../../games/dots/rules';
import { seatOf } from '../../games/seats';
import type { GameResult } from '../../games';
import type { BoardProps } from '../types';
import { lineAfterKey, SPOTS, spotOf, type Spot } from './lattice';
import './dots.css';

// Drawing units. The board scales to the width it gets.
const HALF = 30;
const MARGIN = 16;
const TOTAL = SIZE * 2 * HALF + 2 * MARGIN;
const at = (step: number) => MARGIN + step * HALF;
const percent = (units: number) => `${(units / TOTAL) * 100}%`;

type Seen = {
  readonly state: DotsState;
  /** The lines drawn and boxes closed since the state before. Empty when that is not known. */
  readonly lines: readonly number[];
  readonly boxes: readonly number[];
  /** The seats that were given up since the state before. */
  readonly left: readonly number[];
};

const NOTHING = { lines: [], boxes: [], left: [] } as const;

const filledSince = (before: readonly (number | null)[], now: readonly (number | null)[]) =>
  now.flatMap((seat, index) => (seat !== null && before[index] === null ? [index] : []));

/** The state does not say which line came last, so it is worked out from the one before. */
function see(before: Seen, state: DotsState): Seen {
  const old = before.state;
  const sameGame =
    old.players.join() === state.players.join() &&
    old.lines.every((seat, line) => seat === null || seat === state.lines[line]);
  if (!sameGame) return { state, ...NOTHING };
  const lines = filledSince(old.lines, state.lines);
  const left = state.left.flatMap((gone, seat) => (gone && !old.left[seat] ? [seat] : []));
  if (lines.length > 0) return { state, lines, boxes: filledSince(old.boxes, state.boxes), left };
  return left.length > 0 ? { ...before, state, left } : { ...before, state };
}

/** One pattern per seat, so that four players can be told apart without colour. */
function Mark({ seat }: { seat: number }) {
  switch (seat) {
    case 0:
      return <rect className="dots-fill" x="2" y="2" width="36" height="36" rx="4" />;
    case 1:
      return <rect className="dots-frame" x="5" y="5" width="30" height="30" rx="2" />;
    case 2:
      return <path className="dots-stripes" d="M4 16 16 4M4 36 36 4M24 36 36 24" />;
    default:
      return (
        <g className="dots-fill">
          {[9, 31].flatMap((y) => [9, 31].map((x) => <circle key={`${x} ${y}`} cx={x} cy={y} r="5.5" />))}
          <circle cx="20" cy="20" r="5.5" />
        </g>
      );
  }
}

const MARK_NAMES = ['Solid squares', 'Frames', 'Stripes', 'Spots'];

const place = ({ across, row, column }: Spot): string =>
  `${across ? 'across' : 'down'}, row ${Math.floor(row / 2) + 1}, column ${Math.floor(column / 2) + 1}`;

export default function DotsBoard({ state, me, nameOf, result, act }: BoardProps<DotsState>) {
  const [seen, setSeen] = useState<Seen>({ state, ...NOTHING });
  const [refused, setRefused] = useState<{ state: DotsState; text: string } | null>(null);
  const [current, setCurrent] = useState(SPOTS[0]!.line);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  if (seen.state !== state) setSeen(see(seen, state));

  const mySeat = me === null ? -1 : seatOf(state, me);
  const myTurn = result === null && mySeat === state.turn;
  const person = (seat: number) => (state.players[seat] === me ? 'You' : nameOf(state.players[seat] ?? ''));

  const detail = (): string => {
    if (refused?.state === state) return refused.text;
    if (result?.reason === 'left') {
      const gone = state.left.flatMap((left, seat) => (left ? [person(seat)] : []));
      return `${gone.join(' and ')} left the game.`;
    }
    if (seen.left.length > 0) return `${seen.left.map(person).join(' and ')} left the game.`;
    if (seen.lines.length > 1) return `${seen.lines.length} new lines.`;
    const last = seen.lines[0];
    if (last !== undefined) {
      const closed = seen.boxes.length;
      return `${person(state.lines[last]!)} ${closed === 0 ? 'drew a line' : closed === 1 ? 'closed a box' : `closed ${closed} boxes`}.`;
    }
    if (result) return 'Every box is closed.';
    if (myTurn) return 'Choose a line between two dots.';
    return state.lines.some((seat) => seat !== null) ? '' : 'No lines yet.';
  };

  // Everyone else sees the latest line on the board; a screen reader needs to be told.
  const where = refused?.state !== state && seen.lines.length === 1 && seen.left.length === 0 ? seen.lines[0] : undefined;

  const play = (line: number) => {
    setCurrent(line);
    if (result || mySeat < 0) return;
    if (!myTurn) {
      setRefused({ state, text: `Wait for ${person(state.turn)}.` });
    } else if (state.lines[line] !== null) {
      setRefused({ state, text: 'That line is already drawn. Choose another.' });
    } else {
      setRefused(null);
      act({ line } satisfies DotsMove);
    }
  };

  const onKeyDown = (event: KeyboardEvent, line: number) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const next = lineAfterKey(line, event.key);
    if (next === null) return;
    event.preventDefault();
    buttons.current[next]?.focus();
  };

  const aboutBox = (box: number | null, side: string): string => {
    if (box === null) return '';
    const owner = state.boxes[box] ?? null;
    if (owner !== null) return ` Box ${side}: ${person(owner)}.`;
    const sides = SPOTS.filter((spot) => spot.boxes.includes(box) && state.lines[spot.line] !== null).length;
    return ` Box ${side}: ${sides === 1 ? '1 side' : `${sides} sides`} drawn.`;
  };

  const labelOf = (spot: Spot): string => {
    const owner = state.lines[spot.line] ?? null;
    const text = place(spot);
    const [first, second] = spot.across ? ['above', 'below'] : ['on the left', 'on the right'];
    return (
      `${text.charAt(0).toUpperCase()}${text.slice(1)}. ${owner === null ? 'Free' : `Drawn by ${person(owner)}`}.` +
      aboutBox(spot.boxes[0], first!) +
      aboutBox(spot.boxes[1], second!)
    );
  };

  return (
    <section className="dots" aria-label="Dots and Boxes">
      <div className="dots-top">
        <p className="dots-status" role="status">
          {result || myTurn ? (
            <strong>{result ? endingOf(result, me, nameOf) : 'Your turn'}</strong>
          ) : (
            <strong className="dots-waiting">
              <span className="dots-who">{nameOf(state.players[state.turn]!)}</span> to play
            </strong>
          )}{' '}
          <span className="dots-detail">
            {detail()}
            {where !== undefined && <span className="dots-unseen"> The line is {place(spotOf(where))}.</span>}
          </span>
        </p>
        {mySeat < 0 && <span className="dots-badge">Watching</span>}
      </div>

      <ul className="dots-players" aria-label="Players and boxes closed">
        {state.players.map((player, seat) => {
          const plays = result === null && state.turn === seat;
          const won = result?.winners.includes(player);
          const role = state.left[seat] ? 'Left' : won ? (result!.winners.length > 1 ? 'Tied' : 'Winner') : plays ? 'To play' : '';
          return (
            <li key={player} data-turn={plays} data-left={state.left[seat]}>
              <svg className="dots-mark" viewBox="0 0 40 40" role="img" aria-label={MARK_NAMES[seat]}>
                <Mark seat={seat} />
              </svg>
              <span className="dots-person">
                <span className="dots-name" dir="auto">
                  {nameOf(player)}
                </span>
                <span className="dots-role">{[player === me && 'You', role].filter(Boolean).join(' · ')}</span>
              </span>
              <span className="dots-score">{state.scores[seat]}</span>
            </li>
          );
        })}
      </ul>

      <div className="dots-board" role="group" aria-label="Board. Arrow keys move between lines." data-open={myTurn}>
        <svg className="dots-picture" viewBox={`0 0 ${TOTAL} ${TOTAL}`} aria-hidden="true">
          {Array.from({ length: BOXES }, (_, box) => {
            const owner = state.boxes[box] ?? null;
            if (owner === null) return null;
            const x = at(2 * (box % SIZE) + 1) - 20;
            const y = at(2 * Math.floor(box / SIZE) + 1) - 20;
            return (
              <g key={box} transform={`translate(${x} ${y})`}>
                <Mark seat={owner} />
              </g>
            );
          })}
        </svg>

        {SPOTS.map((spot) => {
          const { line, across, row, column } = spot;
          const drawn = state.lines[line] !== null;
          const middle: CSSProperties = { left: percent(at(column)), top: percent(at(row)) };
          return (
            <div key={line} className="dots-spot" data-across={across}>
              <button
                ref={(element) => {
                  buttons.current[line] = element;
                }}
                type="button"
                className="dots-hit"
                style={{ ...middle, width: percent(2 * HALF), height: percent(2 * HALF) }}
                aria-label={labelOf(spot)}
                aria-disabled={!myTurn || drawn}
                tabIndex={line === current ? 0 : -1}
                onFocus={() => setCurrent(line)}
                onClick={() => play(line)}
                onKeyDown={(event) => onKeyDown(event, line)}
              />
              <span
                className="dots-line"
                style={{ ...middle, [across ? 'width' : 'height']: percent(2 * HALF) }}
                data-drawn={drawn}
                data-latest={seen.lines.includes(line)}
              />
            </div>
          );
        })}

        <svg className="dots-picture dots-dots" viewBox={`0 0 ${TOTAL} ${TOTAL}`} aria-hidden="true">
          {Array.from({ length: (SIZE + 1) ** 2 }, (_, dot) => (
            <circle key={dot} cx={at(2 * (dot % (SIZE + 1)))} cy={at(2 * Math.floor(dot / (SIZE + 1)))} r={5} />
          ))}
        </svg>
      </div>
    </section>
  );
}

function endingOf({ winners }: GameResult, me: string | null, nameOf: (player: string) => string): string {
  if (winners.length === 0) return 'Nobody won';
  const iWon = winners.some((winner) => winner === me);
  const names = [...(iWon ? ['You'] : []), ...winners.filter((winner) => winner !== me).map(nameOf)];
  if (names.length === 1) return `${names[0]} won`;
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)} tied`;
}
