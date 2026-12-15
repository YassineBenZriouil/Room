import { useEffect, useRef, useSyncExternalStore } from 'react';
import { MAX_PEOPLE, type RoomSession, type RoomSnapshot, type UnavailableReason } from '../net';
import CopyLink from './CopyLink';
import Icon, { type IconName } from './Icon';

interface Props {
  session: RoomSession;
  onLeave: () => void;
  onJoinAgain: () => void;
  onCreate: () => void;
}

const UNAVAILABLE: Record<UnavailableReason, string> = {
  offline: 'This browser is offline. Check your internet connection, then try again.',
  relays: 'The public relays that introduce people did not answer. Check your connection, then try again.',
  timeout: 'No public relay answered within 15 seconds. Check your connection, then try again.',
  insecure: 'Room works only on an HTTPS address or on localhost. Open it there, then try again.',
  setup: 'This browser could not set up the room. Check that site storage is allowed, then try again.',
};

interface Ending {
  title: string;
  text: string;
  action: string;
}

function endingOf({ status, reason }: RoomSnapshot): Ending | null {
  if (status === 'left') {
    return { title: 'You left', text: 'Join again here, or open the same link later.', action: 'Join again' };
  }
  if (status === 'full') {
    return {
      title: 'This room is full',
      text: `It already has ${MAX_PEOPLE} people. Try again when someone has left.`,
      action: 'Try again',
    };
  }
  if (status === 'unavailable') {
    return { title: 'Could not connect', text: UNAVAILABLE[reason ?? 'setup'], action: 'Try again' };
  }
  return null;
}

const LIVE: Record<'joining' | 'waiting' | 'connected' | 'blocked', { icon: IconName; text: string }> = {
  joining: { icon: 'dashed', text: 'Connecting' },
  waiting: { icon: 'circle', text: 'Waiting for others. Share the link.' },
  connected: { icon: 'check', text: 'Connected' },
  blocked: { icon: 'alert', text: 'Nobody is connected yet.' },
};

export default function RoomScreen({ session, onLeave, onJoinAgain, onCreate }: Props) {
  const room = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const ending = endingOf(room);
  const title = ending?.title ?? 'Your room';
  const heading = useRef<HTMLHeadingElement>(null);
  const shownTitle = useRef(title);

  useEffect(() => {
    if (shownTitle.current === title) return;
    shownTitle.current = title;
    heading.current?.focus();
  }, [title]);

  const live = ending ? null : LIVE[room.status as keyof typeof LIVE];

  return (
    <section className="stack">
      <h1 ref={heading} tabIndex={-1} data-focus>
        {title}
      </h1>

      {ending && (
        <>
          <p className={room.status === 'unavailable' ? 'notice' : 'lede'} role="alert">
            {room.status === 'unavailable' && <Icon name="alert" />}
            <span>{ending.text}</span>
          </p>
          <div className="actions">
            <button type="button" className="btn btn-primary" onClick={onJoinAgain}>
              {ending.action}
            </button>
            <button type="button" className="btn btn-ghost" onClick={onCreate}>
              Create a new room
            </button>
          </div>
        </>
      )}

      {live && (
        <>
          <p className="status" role="status">
            <Icon name={live.icon} />
            <span>{live.text}</span>
          </p>

          {room.someoneBlocked && (
            <p className="notice" role="alert">
              <Icon name="alert" />
              <span>
                Could not connect directly to someone. One of your networks may block direct connections. Trying another
                network can help.
              </span>
            </p>
          )}

          <div className="card">
            <div className="card-head">
              <h2 className="label">People</h2>
              <span className="count">
                {room.others.length + 1} of {MAX_PEOPLE}
              </span>
            </div>
            <ul className="people" aria-label="People in the room">
              <li>
                <span className="name" dir="auto">
                  {room.selfName}
                </span>
                <span className="badge">You</span>
              </li>
              {room.others.map((person) => (
                <li key={person.id}>
                  <span className="name" dir="auto">
                    {person.name ?? 'Someone without a name'}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {room.openInAnotherTab && <p className="note">You also have this room open in another tab.</p>}

          <CopyLink>
            <button type="button" className="btn btn-ghost" onClick={onLeave}>
              Leave
            </button>
          </CopyLink>
        </>
      )}
    </section>
  );
}
