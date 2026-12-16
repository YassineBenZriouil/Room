import { useId, useRef, useState, type FormEvent } from 'react';
import { cleanGuess, MAX_GUESS_LENGTH } from '../../games/draw/guess';
import { MAX_TRIES, type Verdict } from '../../games/draw/state';

interface Props {
  /** Guesses that the drawer has checked this turn. */
  tries: number;
  /** What the drawer said about the latest of them. */
  latest: Verdict | null;
  onGuess: (text: string) => void;
}

function guessError(input: string): string {
  if (input.trim() === '') return 'Type a guess.';
  if ([...input.trim()].length > MAX_GUESS_LENGTH) return `Use ${MAX_GUESS_LENGTH} characters or fewer.`;
  return 'Use letters or numbers.';
}

/** Give it a new `key` every turn. */
export default function GuessBox({ tries, latest, onGuess }: Props) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  /** `answeredAt`: how many checked guesses there are once this one has its answer. */
  const [sent, setSent] = useState<{ text: string; answeredAt: number } | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const field = input.current!;
    field.focus();
    const text = cleanGuess(value);
    if (text === null) {
      setError(guessError(value));
      // Restart the shake on every failed try.
      field.classList.remove('shake');
      void field.offsetWidth;
      field.classList.add('shake');
      return;
    }
    onGuess(text);
    setSent({ text, answeredAt: Math.max(tries, sent?.answeredAt ?? 0) + 1 });
    setValue('');
    setError(null);
  };

  const left = MAX_TRIES - tries;
  const answered = sent !== null && tries >= sent.answeredAt;
  let reply = '';
  if (sent && !answered) reply = `Sent “${sent.text}”.`;
  // Only this person sees which guess was close.
  else if (sent && latest === 'close') reply = `“${sent.text}” is close.`;
  else if (sent && latest === 'wrong') reply = `“${sent.text}” is wrong.`;

  return (
    <form className="draw-guess" data-above-keyboard onSubmit={submit} noValidate>
      <label className="label" htmlFor={id}>
        Your guess
      </label>
      <div className="draw-guess-row">
        <input
          ref={input}
          id={id}
          className="input"
          type="text"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="send"
          value={value}
          aria-invalid={error !== null}
          aria-describedby={`${id}-reply`}
          onChange={(event) => {
            setValue(event.target.value);
            setError(null);
          }}
        />
        <button type="submit" className="btn btn-primary">
          Guess
        </button>
      </div>
      <div id={`${id}-reply`} className="draw-reply" role="status">
        {error ? <p className="error-text">{error}</p> : <p dir="auto">{reply}</p>}
        {left <= 5 && <p>{left === 1 ? '1 guess left' : `${left} guesses left`}</p>}
      </div>
    </form>
  );
}
