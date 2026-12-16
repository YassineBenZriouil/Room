import { useEffect, useRef, useState, type ReactNode } from 'react';
import { canShare, shareLink } from '../app/share';

const DONE_MS = 1500;

interface Props {
  /** When something else on the screen matters more. */
  quiet?: boolean;
  /** Little room, so the label is one word where it can be. */
  short?: boolean;
  children: ReactNode;
}

/** "Copy link" in a row with other actions. On a phone it opens the share sheet instead, and copies
 * only if that fails. If the clipboard is blocked too, the link appears below. */
export default function CopyLink({ quiet = false, short = false, children }: Props) {
  const [shares] = useState(canShare);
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

  const share = async () => {
    if (!(await shareLink(location.href))) await copy();
  };

  let label = shares ? 'Share link' : 'Copy link';
  if (shares && short) label = 'Share';

  return (
    <>
      <div className="actions actions-call">
        <button
          type="button"
          className={`btn btn-copy ${quiet ? 'btn-ghost' : 'btn-primary'}`}
          aria-live="polite"
          onClick={() => void (shares ? share() : copy())}
        >
          {copied ? 'Copied' : label}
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
