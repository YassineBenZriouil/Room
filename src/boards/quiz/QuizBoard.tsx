import { useEffect, useId, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { currentQuestion, quiz } from '../../games/quiz/rules';
import { readQuizMemory, type QuizAction } from '../../games/quiz/secrets';
import type { QuizState } from '../../games/quiz/state';
import { activeSeats, seatOf } from '../../games/seats';
import type { BoardProps } from '../types';
import { FinalScores, FinalTitle, Name, PlayIcon, Progress, Scores, useKeptFocus, type PlayerRow } from '../shared/parts';
import './quiz.css';

const ARROWS: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select'));

/** Keys 1 to 4 answer from anywhere on the page, except while typing or in a dialog. */
function useNumberKeys(choose: ((choice: number) => void) | null, count: number) {
  useEffect(() => {
    if (!choose) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTyping(event.target) || (event.target instanceof Element && event.target.closest('dialog, [role=dialog]'))) return;
      const choice = /^[1-9]$/.test(event.key) ? Number(event.key) - 1 : -1;
      if (choice < 0 || choice >= count) return;
      event.preventDefault();
      choose(choice);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [choose, count]);
}

export default function QuizBoard({ state, me, nameOf, result, endsAt, memory, act }: BoardProps<QuizState, unknown>) {
  const id = useId();
  const kept = useKeptFocus();
  const list = useRef<HTMLOListElement>(null);

  const { phase, turn } = state;
  const final = result ?? quiz.result(state);
  const { text, options, right } = currentQuestion(state);
  const seat = me === null ? -1 : seatOf(state, me);
  const playing = seat >= 0;
  const picked = playing ? (state.answers[seat] ?? readQuizMemory(state, memory)?.choice ?? null) : null;
  const sealed = playing && (picked !== null || state.sealed[seat] !== null);
  const canAnswer = playing && phase === 'answer' && !sealed && !final;

  const choose = (choice: number) => {
    const action: QuizAction = { type: 'answer', choice };
    act(action);
  };
  useNumberKeys(canAnswer ? choose : null, options.length);

  const onArrow = (event: ReactKeyboardEvent) => {
    const step = ARROWS[event.key];
    const buttons = [...(list.current?.querySelectorAll('button') ?? [])];
    const at = buttons.findIndex((button) => button === document.activeElement);
    if (step === undefined || at < 0 || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    buttons[(at + step + buttons.length) % buttons.length]?.focus();
  };

  const name = (each: number) => <Name player={state.players[each]!} me={me} nameOf={nameOf} />;
  const waitingFor = activeSeats(state).filter((each) => state.sealed[each] === null).length;
  const gotIt = right !== null && state.answers[seat] === right;

  let status: ReactNode;
  if (right !== null) {
    const answer = <>The answer is {options[right]}.</>;
    if (!playing) status = answer;
    else if (state.answers[seat] === null) status = <>You did not answer in time. {answer}</>;
    else status = <>{gotIt ? 'You are right.' : `You chose ${options[picked ?? 0]}.`} {answer}</>;
  } else if (phase === 'reveal') status = 'Opening the answers.';
  else if (!playing) status = 'You are watching.';
  else if (!sealed) status = 'Choose an answer. Your first choice counts.';
  else status = `Your answer is sealed. Waiting for ${waitingFor === 1 ? '1 person' : `${waitingFor} people`}.`;

  const rows = state.players.map((player, each): PlayerRow => {
    const base = { player, name: name(each), score: state.scores[each] ?? 0, left: state.left[each] === true };
    const answer = state.answers[each] ?? null;
    if (right !== null && answer !== null) {
      const hit = answer === right;
      const note = base.left ? 'Left the game' : hit ? 'Right' : 'Wrong';
      return { ...base, gain: hit ? 1 : 0, note, icon: base.left ? 'left' : hit ? 'right' : 'wrong' };
    }
    if (base.left) return { ...base, note: 'Left the game', icon: 'left' };
    if (right !== null) return { ...base, note: 'No answer', icon: 'none' };
    if (state.sealed[each] !== null) return { ...base, note: 'Answered', icon: 'sealed' };
    return { ...base, note: phase === 'answer' ? 'Thinking' : 'No answer', icon: phase === 'answer' ? 'waiting' : 'none' };
  });

  return (
    <section className="play quiz" aria-label="Quick quiz" {...kept}>
      {!final && (
        <Progress endsAt={phase === 'reveal' ? null : endsAt} total={quiz.timer(state)?.ms ?? null} urgent={canAnswer}>
          Question {turn + 1} of {state.questions.length}
        </Progress>
      )}

      {/* The question and the result are read out when they change, without taking the focus. */}
      <div className="play-status" role="status">
        {final ? (
          <FinalTitle result={final} me={me} nameOf={nameOf} />
        ) : (
          <h2 id={`${id}-question`} className="play-title quiz-question" tabIndex={-1}>
            {text}
          </h2>
        )}
      </div>

      {final ? (
        <FinalScores result={final} me={me} nameOf={nameOf} seats={state} />
      ) : (
        <>
          <ol ref={list} className="quiz-options" aria-labelledby={`${id}-question`} onKeyDown={onArrow}>
            {options.map((option, place) => {
              const isRight = right === place;
              const pickers = state.players.map((_, each) => each).filter((each) => state.answers[each] === place);
              const mine = picked === place;
              const inside = (
                <>
                  <span className="quiz-key">{place + 1}</span>
                  <span className="quiz-text">
                    <span className="quiz-option">{option}</span>
                    {right !== null && pickers.length > 0 && (
                      <span className="quiz-pickers">
                        <span className="play-hidden">. Chosen by </span>
                        {pickers.map((each, i) => (
                          <span key={each}>
                            {i > 0 && ', '}
                            {name(each)}
                          </span>
                        ))}
                      </span>
                    )}
                  </span>
                  {right === null && mine && (
                    <span className="quiz-mark">
                      <PlayIcon name="sealed" />
                      Your answer
                    </span>
                  )}
                  {isRight && (
                    <span className="quiz-mark">
                      <PlayIcon name="right" />
                      Right answer
                    </span>
                  )}
                  {right !== null && !isRight && mine && (
                    <span className="quiz-mark">
                      <PlayIcon name="wrong" />
                      Wrong
                    </span>
                  )}
                </>
              );
              const look = { className: 'quiz-row', 'data-mine': mine && right === null, 'data-right': isRight };
              return (
                <li key={place}>
                  {playing ? (
                    // Stays a button that can be focused, so that the keyboard keeps its place.
                    <button type="button" {...look} aria-disabled={!canAnswer} onClick={() => canAnswer && choose(place)}>
                      {inside}
                    </button>
                  ) : (
                    <div {...look}>{inside}</div>
                  )}
                </li>
              );
            })}
          </ol>

          <p className="play-detail quiz-status" role="status">
            {status}
          </p>

          <Scores rows={rows} />
        </>
      )}
    </section>
  );
}
