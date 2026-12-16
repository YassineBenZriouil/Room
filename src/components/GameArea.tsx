// The game table next to the call: choosing a game, taking seats, the board, and what comes after.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { reloadIfReachable } from '../app/reload';
import { loadBoard, type AnyBoard } from '../boards';
import { GAMES, type GameId } from '../games';
import { NO_NAME, type TableEngine, type TableSeat, type TableSnapshot } from '../table';
import BoardGuard from './BoardGuard';
import GamePicker from './GamePicker';
import Icon from './Icon';

const listNames = new Intl.ListFormat('en', { type: 'conjunction' });

/** The board of the game on the table. Null `Board` without `failed` means it is on its way. */
function useBoard(game: GameId | null) {
  const [loaded, setLoaded] = useState<{ game: GameId; Board: AnyBoard | null } | null>(null);
  useEffect(() => {
    if (!game) return undefined;
    let current = true;
    loadBoard(game).then(
      (Board) => current && setLoaded({ game, Board }),
      () => current && setLoaded({ game, Board: null }),
    );
    return () => {
      current = false;
    };
  }, [game]);
  const mine = loaded?.game === game ? loaded : null;
  return { Board: mine?.Board ?? null, failed: mine !== null && mine.Board === null };
}

interface Props {
  engine: TableEngine;
  /** People who are connected now, me included. */
  present: number;
}

export default function GameArea({ engine, present }: Props) {
  const table = useSyncExternalStore(engine.subscribe, engine.getSnapshot);
  const { Board, failed } = useBoard(table.game);
  const area = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const hadFocus = useRef(false);
  /** The finished game under which the picker is open. */
  const [pickingAfter, setPickingAfter] = useState<string | null>(null);

  const { stage, id, can } = table;
  const game = GAMES.find((each) => each.id === table.game);
  const isPicking = stage === 'idle' || (stage === 'over' && pickingAfter === id);

  // A button that was pressed is often gone afterwards, so the focus needs a place to land.
  useLayoutEffect(() => {
    if (hadFocus.current && document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
    hadFocus.current = area.current?.contains(document.activeElement) ?? false;
  });

  const hasFailed = failed || table.failed;

  return (
    <section
      ref={area}
      className="table"
      data-stage={stage}
      // Not the name of the game: the board inside it already has that.
      aria-label="Game table"
      onFocus={() => {
        hadFocus.current = true;
      }}
      onBlur={(event) => {
        // Not when the focused element is being removed: that is the case to notice.
        if (event.target.isConnected) hadFocus.current = false;
      }}
    >
      <div className="table-head">
        <h2 id="table-title" ref={heading} tabIndex={-1} className="table-title">
          {game?.name ?? 'Play a game'}
        </h2>
        {(stage === 'playing' || stage === 'loading') && <GameActions table={table} engine={engine} key={id} />}
      </div>

      {/* Boards speak for themselves, so this stays silent during a game. */}
      <p className="sr-only" role="status">
        {stage === 'seating' && `${game!.name}. ${seatedText(table.seats)}`}
      </p>

      {stage === 'seating' && (
        <Seating table={table} engine={engine} max={game!.maxPlayers} min={game!.minPlayers} />
      )}
      {hasFailed && <LoadProblem />}

      {table.elsewhere && stage !== 'over' && stage !== 'seating' && (
        <div className="notice notice-quiet">
          <Icon name="alert" />
          <span>You are playing in another tab of this browser.</span>
          <button type="button" className="btn btn-ghost" onClick={engine.playHere}>
            Play here
          </button>
        </div>
      )}
      <HeldPlayers table={table} />

      {(stage === 'playing' || stage === 'over') && (
        <BoardGuard
          key={id}
          fallback={
            <p className="notice" role="alert">
              <Icon name="alert" />
              <span>Something went wrong in this game. The call is not affected. Reload the page to try to go on.</span>
            </p>
          }
        >
          {Board && table.board ? <Board {...table.board} /> : !hasFailed && <Loading />}
        </BoardGuard>
      )}
      {stage === 'loading' && !hasFailed && <Loading />}

      {stage === 'over' && (
        <div className="actions">
          {can.again && (
            <button type="button" className="btn btn-primary" onClick={engine.again}>
              Play again
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost"
            aria-expanded={isPicking}
            onClick={() => setPickingAfter(isPicking ? null : id)}
          >
            Choose another game
          </button>
        </div>
      )}
      {isPicking && <GamePicker present={present} onChoose={engine.choose} />}
    </section>
  );
}

/** Browsers remember a failed download until the page is loaded again, so importing it again cannot work. */
function LoadProblem() {
  const [state, setState] = useState<'idle' | 'busy' | 'unreachable'>('idle');
  const reload = async () => {
    if (state === 'busy') return;
    setState('busy');
    if (!(await reloadIfReachable())) setState('unreachable');
  };
  return (
    <div className="stack-tight">
      <p className="notice" role="alert">
        <Icon name="alert" />
        <span>
          {state === 'unreachable'
            ? 'Still no connection to this site. Check your internet connection, then try again.'
            : 'The game could not be downloaded. Trying again reloads the page and brings you back to this room and game.'}
        </span>
      </p>
      <div className="actions">
        <button type="button" className="btn btn-primary" aria-disabled={state === 'busy'} onClick={() => void reload()}>
          Try again
        </button>
      </div>
    </div>
  );
}

const Loading = () => (
  <p className="status" role="status">
    <Icon name="dashed" />
    <span>Getting the game</span>
  </p>
);

const seatedText = (seats: readonly TableSeat[]) =>
  `${listNames.format(seats.map(({ name }) => name))} ${seats.length === 1 ? 'has' : 'have'} a seat.`;

function Seating({ table, engine, min, max }: { table: TableSnapshot; engine: TableEngine; min: number; max: number }) {
  const { seats, can, seated } = table;
  const missing = min - seats.length;
  const isWaiting = seats.some(({ presence }) => presence !== 'here');

  let text: ReactNode = 'Anyone with a seat can start the game.';
  if (missing > 0) text = seated ? 'Waiting for one more player. Others in the room can take a seat.' : 'One more player is needed.';
  else if (isWaiting) text = 'The game can start when everyone with a seat is connected.';
  else if (!seated && !can.sit) text = 'All seats are taken. You can watch.';

  return (
    <div className="stack-tight">
      <ol className="seats" aria-label="Seats">
        {Array.from({ length: max }, (_, i) => {
          const seat = seats[i];
          return (
            <li key={i} data-free={!seat}>
              <span className="seat-number" aria-hidden="true">
                {i + 1}
              </span>
              <span className="seat-name" dir="auto">
                {seat?.name ?? 'Free seat'}
              </span>
              {seat && seat.presence !== 'here' && <span className="seat-note">Reconnecting</span>}
            </li>
          );
        })}
      </ol>
      <p className="note">{text}</p>
      <div className="actions">
        {can.sit && (
          <button type="button" className="btn btn-primary" onClick={engine.sit}>
            Take a seat
          </button>
        )}
        {seated && (
          <button type="button" className="btn btn-primary" aria-disabled={!can.start} onClick={() => can.start && engine.start()}>
            Start
          </button>
        )}
        {can.stand && seats.length > 1 && (
          <button type="button" className="btn btn-ghost" onClick={engine.stand}>
            Give up my seat
          </button>
        )}
        {can.stop && (
          <button type="button" className="btn btn-ghost" onClick={engine.stop}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}

/** Both actions are final, so they ask once more. */
function GameActions({ table: { can, seats }, engine }: { table: TableSnapshot; engine: TableEngine }) {
  const [asking, setAsking] = useState<'stop' | 'stand' | null>(null);
  const yes = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLDivElement>(null);
  const shown = useRef(asking);

  useLayoutEffect(() => {
    if (shown.current === asking) return;
    shown.current = asking;
    if (asking) yes.current?.focus();
    else opener.current?.querySelector('button')?.focus();
  }, [asking]);

  if (asking) {
    return (
      <div className="table-actions" data-asking role="group" aria-label={asking === 'stop' ? 'Stop the game for everyone?' : 'Give up your seat for good?'}>
        <button ref={yes} type="button" className="btn btn-primary" onClick={engine[asking]}>
          {asking === 'stop' ? 'Stop for everyone' : 'Give up my seat'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => setAsking(null)}>
          Keep playing
        </button>
      </div>
    );
  }
  const playing = seats.filter(({ left }) => !left).length;
  return (
    <div className="table-actions" ref={opener}>
      {/* With two players it would end the game, which "Stop" says more clearly. */}
      {can.stand && playing > 2 && (
        <button type="button" className="btn btn-ghost" onClick={() => setAsking('stand')}>
          Give up seat
        </button>
      )}
      {can.stop && (
        <button type="button" className="btn btn-ghost" onClick={() => setAsking('stop')}>
          Stop
        </button>
      )}
    </div>
  );
}

function HeldPlayers({ table: { stage, seats } }: { table: TableSnapshot }) {
  // Right after opening the page nobody has been met yet, which is not the same as having dropped.
  const held = stage === 'playing' ? seats.filter(({ name, presence, left }) => presence === 'held' && !left && name !== NO_NAME) : [];
  return (
    <div className="live" role="status">
      {held.length > 0 && (
        <p className="status">
          <Icon name="dashed" />
          <span>
            {listNames.format(held.map(({ name }) => name))} {held.length === 1 ? 'is' : 'are'} reconnecting. The seat is
            kept for a short time.
          </span>
        </p>
      )}
    </div>
  );
}
