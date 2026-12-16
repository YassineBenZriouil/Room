// The parts that the draw and quiz boards have in common.
import { useCallback, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import type { GameResult, PlayerId } from '../../games';
import type { Seats } from '../../games/seats';
import './parts.css';

const ICONS = {
  pen: <path d="m4 20 1-4.5L16.5 4 20 7.5 8.5 19 4 20ZM14 6.5l3.5 3.5" />,
  eraser: <path d="m8.5 19.5-4.8-4.8a1.5 1.5 0 0 1 0-2.1l8.4-8.4a1.5 1.5 0 0 1 2.1 0l5.6 5.6a1.5 1.5 0 0 1 0 2.1l-7.6 7.6H20M8.2 8.1l7.7 7.7" />,
  undo: <path d="M8 4.5 3.5 9 8 13.5M4 9h10a6 6 0 0 1 0 12h-3" />,
  clear: <path d="M4 6.5h16M9 6.5V4h6v2.5M6.5 6.5 7.5 20h9l1-13.5M10.5 10.5v6M13.5 10.5v6" />,
  right: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  wrong: <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />,
  close: <path d="M4.5 10c2.5-3 5-3 7.5-1s5 2 7.5-1M4.5 16c2.5-3 5-3 7.5-1s5 2 7.5-1" />,
  waiting: <path strokeWidth="3" d="M5.5 12v.01M12 12v.01M18.5 12v.01" />,
  sealed: (
    <>
      <rect x="5.5" y="10.5" width="13" height="9.5" rx="2" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </>
  ),
  left: <path d="M13 4.5H5.5v15H13M10.5 12H20M16.5 8.5 20 12l-3.5 3.5" />,
  none: <path d="M6 12h12" />,
  winner: <path d="M7.5 4.5h9V10a4.5 4.5 0 0 1-9 0V4.5ZM7.5 6.5H4v1A3.5 3.5 0 0 0 7.5 11M16.5 6.5H20v1a3.5 3.5 0 0 1-3.5 3.5M12 14.5V19M8.5 19.5h7" />,
};

export type PlayIconName = keyof typeof ICONS;

/** Outline icons in the text colour. The text next to them, or the button's label, says the same. */
export function PlayIcon({ name }: { name: PlayIconName }) {
  return (
    <svg className="play-icon" viewBox="0 0 24 24" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}

/** Text for screen readers only. */
export const Hidden = ({ children }: { children: ReactNode }) => <span className="play-hidden">{children}</span>;

/** "You" for the person using this browser. `bdi` keeps a right-to-left name from reordering the sentence. */
export function Name({ player, me, nameOf, inside }: {
  player: PlayerId;
  me: PlayerId | null;
  nameOf: (player: PlayerId) => string;
  /** Inside a sentence, so "you" without the capital. */
  inside?: boolean;
}) {
  return player === me ? (inside ? 'you' : 'You') : <bdi>{nameOf(player)}</bdi>;
}

function useSecondsLeft(endsAt: number | null): number | null {
  const subscribe = useCallback(
    (changed: () => void) => {
      if (endsAt === null) return () => {};
      const ticking = setInterval(changed, 200);
      return () => clearInterval(ticking);
    },
    [endsAt],
  );
  // A whole number, so the screen updates once a second.
  return useSyncExternalStore(subscribe, () =>
    endsAt === null ? null : Math.max(0, Math.ceil((endsAt - Date.now()) / 1000)),
  );
}

/** The top line of a board: where the game is, and the time left as a number and as a bar. */
export function Progress({ children, endsAt, total, urgent }: {
  children: ReactNode;
  endsAt: number | null;
  /** The length of the whole countdown, in milliseconds. */
  total: number | null;
  /** People have something to do before the time is up, so say it when it is nearly over. */
  urgent: boolean;
}) {
  const seconds = useSecondsLeft(endsAt);
  const share = seconds === null || !total ? 0 : Math.min(1, (seconds * 1000) / total);
  return (
    <div className="play-progress">
      <p className="label">{children}</p>
      {seconds !== null && (
        <p className="play-time" role="timer">
          <span aria-hidden="true">
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
          </span>
          <Hidden>{seconds} seconds left</Hidden>
        </p>
      )}
      <div className="play-bar" aria-hidden="true">
        <div style={{ transform: `scaleX(${share})` }} />
      </div>
      <div className="play-hidden" role="status">
        {urgent && seconds !== null && seconds > 0 && seconds <= 10 ? '10 seconds left' : ''}
      </div>
    </div>
  );
}

export interface PlayerRow {
  readonly player: PlayerId;
  readonly name: ReactNode;
  readonly score: number;
  /** What this person is doing or has just done. */
  readonly note: string;
  readonly icon: PlayIconName;
  /** Points from this turn. */
  readonly gain?: number;
  readonly left: boolean;
}

export function Scores({ rows }: { rows: readonly PlayerRow[] }) {
  return (
    <ul className="play-scores" aria-label="Scores">
      {rows.map(({ player, name, score, note, icon, gain = 0, left }) => (
        <li key={player} data-left={left}>
          <span className="play-who">
            <span className="play-name">{name}</span>
            <span className="play-note">
              <PlayIcon name={icon} />
              {note}
            </span>
          </span>
          <span className="play-score">
            {gain > 0 && <span className="play-gain">+{gain}</span>}
            {score}
            <Hidden> {score === 1 ? 'point' : 'points'}</Hidden>
          </span>
        </li>
      ))}
    </ul>
  );
}

interface FinalProps {
  result: GameResult;
  me: PlayerId | null;
  nameOf: (player: PlayerId) => string;
}

/** Goes inside the board's status element, which stays on the page so that this is read out. */
export function FinalTitle({ result: { winners, reason }, me, nameOf }: FinalProps) {
  const name = (player: PlayerId, inside = false) => <Name player={player} me={me} nameOf={nameOf} inside={inside} />;
  const first = winners[0];
  const verb = first === me ? 'win' : 'wins';

  let title: ReactNode = 'Nobody scored';
  if (reason === 'left') title = 'The game ended early';
  else if (first !== undefined && winners.length === 1) title = <>{name(first)} {verb}</>;
  else if (winners.length > 1) {
    title = (
      <>
        {winners.map((player, i) => (
          <span key={player}>
            {i === 0 ? '' : i === winners.length - 1 ? ' and ' : ', '}
            {name(player, i > 0)}
          </span>
        ))}{' '}
        tie
      </>
    );
  }
  return (
    <>
      <h2 className="play-title" tabIndex={-1}>
        {title}
      </h2>
      {reason === 'left' && (
        <p className="play-detail">
          {first === undefined ? 'Everyone left.' : <>Everyone else left, so {name(first, true)} {verb}.</>}
        </p>
      )}
    </>
  );
}

export function FinalScores({ result, me, nameOf, seats }: FinalProps & { seats: Seats }) {
  const { winners, reason } = result;
  const hasLeft = (player: PlayerId) => seats.left[seats.players.indexOf(player)] === true;
  // People who left cannot win, so they come last and have no place.
  const ranking = (result.scores ?? []).toSorted(
    (a, b) => Number(hasLeft(a.player)) - Number(hasLeft(b.player)) || b.score - a.score,
  );
  const ranked = reason === 'finished' && winners.length > 0;

  return (
    <ol className="play-ranking" aria-label="Final scores">
      {ranking.map(({ player, score }) => {
        const won = winners.includes(player);
        const place = ranking.findIndex((each) => each.score === score) + 1;
        return (
          <li key={player} data-won={won}>
            {ranked && (
              <span className="play-place" aria-hidden="true">
                {!hasLeft(player) && place}
              </span>
            )}
            <span className="play-who">
              <span className="play-name"><Name player={player} me={me} nameOf={nameOf} /></span>
              {(won || hasLeft(player)) && (
                <span className="play-note">
                  <PlayIcon name={won ? 'winner' : 'left'} />
                  {won ? (winners.length > 1 ? 'Shared first place' : 'Winner') : 'Left the game'}
                </span>
              )}
            </span>
            <span className="play-score">
              {score}
              <Hidden> {score === 1 ? 'point' : 'points'}</Hidden>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * When the focused control disappears with a phase change, the focus moves to the board's title
 * instead of getting lost. Spread the result on the board's outermost element.
 */
export function useKeptFocus() {
  const board = useRef<HTMLElement>(null);
  const last = useRef<Element | null>(null);

  useLayoutEffect(() => {
    if (!last.current || last.current.isConnected) return;
    last.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    board.current?.querySelector<HTMLElement>('.play-title')?.focus({ preventScroll: true });
  });

  return {
    ref: board,
    onFocus: (event: React.FocusEvent) => {
      last.current = event.target;
    },
    onBlur: (event: React.FocusEvent) => {
      if (event.target.isConnected) last.current = null;
    },
  };
}
