import { useRef, useState, type FormEvent } from 'react';
import { loadName } from '../app/storage';
import { cleanName, nameError } from '../room/name';
import OfflineNote from './OfflineNote';

export default function NameScreen({ onJoin }: { onJoin: (name: string, withMic: boolean) => void }) {
  const [value, setValue] = useState(loadName);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const join = (withMic: boolean) => {
    const name = cleanName(value);
    if (name !== null) {
      onJoin(name, withMic);
      return;
    }
    setError(nameError(value));
    const field = input.current;
    if (!field) return;
    field.focus();
    // Restart the shake on every failed try.
    field.classList.remove('shake');
    void field.offsetWidth;
    field.classList.add('shake');
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    join(true);
  };

  return (
    <form className="stack" onSubmit={submit} noValidate>
      <h1>Join the room</h1>
      <OfflineNote />
      <div className="field" data-above-keyboard>
        <label className="label" htmlFor="name">
          Your name
        </label>
        <input
          ref={input}
          id="name"
          className="input"
          type="text"
          autoComplete="nickname"
          enterKeyHint="go"
          placeholder="e.g. Sam"
          value={value}
          data-focus
          aria-invalid={error !== null}
          aria-describedby={error ? 'name-error' : undefined}
          onChange={(event) => {
            setValue(event.target.value);
            if (cleanName(event.target.value) !== null) setError(null);
          }}
        />
        {error && (
          <p id="name-error" className="error-text" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="actions">
        <button type="submit" className="btn btn-primary">
          Join with microphone
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => join(false)}>
          Join without microphone
        </button>
      </div>
      <p className="note">
        Without a microphone you can still listen. Room connects people directly, so others in the room can see your IP
        address.
      </p>
    </form>
  );
}
