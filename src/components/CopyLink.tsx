import { useEffect, useRef, useState, type ReactNode } from 'react';

const DONE_MS = 1500;

/** "Copy link" in a row with other actions. If the clipboard is blocked, the link appears below.
 * Quiet when something else on the screen matters more. */
export default function CopyLink({ quiet = false, children }: { quiet?: boolean; children: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  useEffect(() => {
    if (blocked) {
      field.current?.focus();
      field.current?.select();
    }
  }, [blocked]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      setBlocked(false);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), DONE_MS);
    } catch {
      setBlocked(true);
      field.current?.select();
    }
  };

  return (
    <>
      <div className="actions actions-call">
        <button
          type="button"
          className={`btn btn-copy ${quiet ? 'btn-ghost' : 'btn-primary'}`}
          aria-live="polite"
          onClick={() => void copy()}
        >
          {copied ? 'Copied' : 'Copy link'}
        </button>
        {children}
      </div>
      {blocked && (
        <div className="field">
          <label className="label" htmlFor="room-link">
            Room link
          </label>
          <input ref={field} id="room-link" className="input" type="text" readOnly value={location.href} />
          <p className="note">This browser blocked copying. The link is selected, so you can copy it yourself.</p>
        </div>
      )}
    </>
  );
}
