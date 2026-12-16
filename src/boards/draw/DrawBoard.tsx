import type { ReactNode } from 'react';
import { draw } from '../../games/draw/rules';
import { readDrawMemory, type DrawAction } from '../../games/draw/secrets';
import { drawerSeat, isDrawer, mayGuess, type DrawState, type Verdict } from '../../games/draw/state';
import type { Drawing, StrokeMessage } from '../../games/draw/strokes';
import { seatOf } from '../../games/seats';
import type { BoardProps } from '../types';
import Canvas from './Canvas';
import GuessBox from './GuessBox';
import { FinalScores, FinalTitle, Hidden, Name, PlayIcon, Progress, Scores, useKeptFocus, type PlayerRow } from '../shared/parts';
import './draw.css';

export interface DrawBoardProps extends BoardProps<DrawState, unknown> {
  /** This browser's copy of the drawing. One from an earlier turn is shown as empty paper. */
  readonly drawing: Drawing;
  /**
   * The drawer drew something. Send the message to everyone, and apply it to `drawing` here too
   * with `applyStroke`. Several can come at once, so always build on the latest drawing.
   */
  readonly onStroke: (message: StrokeMessage) => void;
}

const VERDICT: Record<Verdict, string> = { right: 'Guessed it', close: 'Close', wrong: 'Wrong' };
const SHOWN_GUESSES = 6;

/** Who draws after this turn, or null if it was the last one. */
function nextDrawer(state: DrawState): number | null {
  for (let turn = state.turn + 1; turn < state.order.length * state.rounds; turn++) {
    const seat = state.order[turn % state.order.length]!;
    if (!state.left[seat]) return seat;
  }
  return null;
}

/** One box for each letter. `word` is null for people who may not see it. */
function Word({ length, word, yours }: { length: number; word: string | null; yours: boolean }) {
  return (
    <p className="draw-word">
      <Hidden>
        {word === null ? `The word has ${length} letters.` : `${yours ? 'Your word is' : 'The word was'} ${word}.`}
      </Hidden>
      {Array.from({ length }, (_, i) => (
        <span key={i} className="draw-letter" data-known={word !== null} aria-hidden="true">
          {word?.[i]}
        </span>
      ))}
      {word === null && (
        <span className="draw-length" aria-hidden="true">
          {length} letters
        </span>
      )}
    </p>
  );
}

export default function DrawBoard({ state, me, nameOf, result, endsAt, memory, act, drawing, onStroke }: DrawBoardProps) {
  const kept = useKeptFocus();
  const final = result ?? draw.result(state);
  const { phase, turn, guessed, ending } = state;

  const seat = me === null ? -1 : seatOf(state, me);
  const drawer = drawerSeat(state);
  const amDrawer = me !== null && isDrawer(state, me);
  // Only the drawer's own browser may show the word before the turn is over.
  const secret = amDrawer ? readDrawMemory(state, memory) : null;
  const word = state.word ?? secret?.word ?? null;
  const send = (action: DrawAction) => act(action);

  const name = (each: number, inside = false) => (
    <Name player={state.players[each]!} me={me} nameOf={nameOf} inside={inside} />
  );
  const isGuesser = seat >= 0 && !amDrawer;
  const hasGuessed = guessed.includes(seat);
  const canGuess = mayGuess(state, seat);
  // Without one there was nothing to draw or guess this turn.
  const hasWord = state.wordLength !== null;

  let title: ReactNode;
  let detail: ReactNode = null;
  if (phase === 'choose') {
    title = amDrawer ? 'Choose a word to draw' : <>{name(drawer)} is choosing a word</>;
    detail = amDrawer ? 'You draw with a mouse, finger or pen.' : null;
  } else if (phase === 'draw') {
    if (amDrawer) title = 'Draw this word';
    else if (hasGuessed) title = 'You guessed it';
    else title = isGuesser ? <>What is {name(drawer)} drawing?</> : <>{name(drawer)} is drawing</>;
    if (isGuesser && !hasGuessed && !canGuess) detail = 'You have no guesses left this turn.';
  } else {
    const onlyGuesser = guessed.length === 1 ? guessed[0]! : null;
    title = {
      'all-guessed': onlyGuesser === null ? 'Everyone guessed it' : <>{name(onlyGuesser)} guessed it</>,
      time: 'Time is up',
      'not-chosen': <>{name(drawer)} did not choose a word</>,
      skipped: <>{name(drawer)} skipped this turn</>,
      'drawer-left': <>{name(drawer)} left the game</>,
    }[ending ?? 'time'];
    const next = nextDrawer(state);
    detail = next === null ? 'That was the last turn.' : <>Next, {name(next, true)} {next === seat ? 'draw' : 'draws'}.</>;
  }
  if (seat < 0 && phase !== 'reveal') detail = 'You are watching.';

  const rows = state.players.map((player, each): PlayerRow => {
    const place = guessed.indexOf(each);
    const base = { player, name: name(each), score: state.scores[each] ?? 0, left: state.left[each] === true };
    // The same points as in the rules: 3, 2, then 1, and one for the drawer each time.
    if (place >= 0) {
      const gain = phase === 'reveal' ? Math.max(1, 3 - place) : 0;
      return { ...base, gain, note: base.left ? 'Left the game' : 'Guessed it', icon: base.left ? 'left' : 'right' };
    }
    if (base.left) return { ...base, note: 'Left the game', icon: 'left' };
    if (each === drawer) {
      const after = ending === 'skipped' ? 'Skipped' : ending === 'not-chosen' ? 'Did not choose' : 'Drew';
      const note = phase === 'choose' ? 'Choosing' : phase === 'draw' ? 'Drawing' : after;
      return { ...base, gain: phase === 'reveal' ? guessed.length : 0, note, icon: 'pen' };
    }
    if (phase === 'draw') return { ...base, note: mayGuess(state, each) ? 'Guessing' : 'No guesses left', icon: 'waiting' };
    return hasWord ? { ...base, note: 'Did not guess it', icon: 'none' } : { ...base, note: 'Waiting', icon: 'waiting' };
  });

  // Every guess keeps its number while older ones fall off the end.
  const total = state.tries.reduce((sum, each) => sum + each, 0);
  const guesses = state.feed.map((entry, i) => ({ ...entry, number: total - state.feed.length + i })).toReversed();
  const latest = guesses.find((entry) => entry.seat === seat)?.verdict ?? null;

  return (
    <section className="play draw" aria-label="Draw and guess" {...kept}>
      {!final && (
        <Progress
          endsAt={endsAt}
          total={draw.timer(state)?.ms ?? null}
          urgent={phase === 'draw' || (phase === 'choose' && amDrawer)}
        >
          Round {Math.floor(turn / state.order.length) + 1} of {state.rounds}
        </Progress>
      )}

      <div className="play-status" role="status" aria-atomic="true">
        {final ? (
          <FinalTitle result={final} me={me} nameOf={nameOf} />
        ) : (
          <>
            <h2 className="play-title" tabIndex={-1}>
              {title}
            </h2>
            {hasWord && (
              <Word length={state.wordLength ?? 0} word={word} yours={amDrawer && phase === 'draw'} />
            )}
            {/* Above the paper it would push the drawing down, so later phases show it below. */}
            {detail && <p className={phase === 'choose' ? 'play-detail' : 'play-hidden'}>{detail}</p>}
          </>
        )}
      </div>

      {final ? (
        <FinalScores result={final} me={me} nameOf={nameOf} seats={state} />
      ) : (
        <>
          {phase === 'choose' && amDrawer && (
            <div className="draw-choices" role="group" aria-label="Words to choose from">
              {secret?.choices.map((choice, index) => (
                <button
                  key={choice}
                  type="button"
                  aria-disabled={secret.word !== null}
                  onClick={() => secret.word === null && send({ type: 'choose', index })}
                >
                  {choice}
                  <Hidden>, {choice.length} letters</Hidden>
                  <span aria-hidden="true">{choice.length} letters</span>
                </button>
              ))}
            </div>
          )}
          {!hasWord && !(phase === 'choose' && amDrawer) && (
            <div className="draw-paper draw-before">
              <PlayIcon name="pen" />
            </div>
          )}
          {hasWord && (
            <Canvas
              turn={turn}
              drawing={drawing}
              onStroke={amDrawer && phase === 'draw' ? onStroke : null}
              label={amDrawer ? 'Your drawing' : `Drawing by ${nameOf(state.players[drawer]!)}`}
            />
          )}
          {detail && phase !== 'choose' && (
            <p className="play-detail" aria-hidden="true">
              {detail}
            </p>
          )}

          {canGuess && (
            <GuessBox
              key={turn}
              tries={state.tries[seat] ?? 0}
              latest={latest}
              onGuess={(text) => send({ type: 'guess', text })}
            />
          )}

          {hasWord && (
            <div className="draw-feed">
              <h3 className="label">Guesses</h3>
              <div role="log" aria-label="Guesses, newest first">
                <ul>
                  {guesses.slice(0, SHOWN_GUESSES).map(({ number, seat: by, verdict, text }) => (
                    <li key={number} data-verdict={verdict}>
                      <PlayIcon name={verdict} />
                      <span className="draw-guess-text">
                        <span className="draw-by">{name(by)}</span> {text !== null && <bdi>{text}</bdi>}
                      </span>
                      <span className="draw-verdict">{VERDICT[verdict]}</span>
                    </li>
                  ))}
                </ul>
              </div>
              {guesses.length === 0 && <p className="note">{phase === 'draw' ? 'No guesses yet.' : 'Nobody guessed.'}</p>}
            </div>
          )}

          <Scores rows={rows} />

          {amDrawer && phase !== 'reveal' && (
            <div className="actions">
              <button type="button" className="btn btn-ghost" onClick={() => send({ type: 'skip' })}>
                Skip this turn
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
